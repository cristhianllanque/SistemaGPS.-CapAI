import asyncio
import math
import struct
import logging
from datetime import datetime, timedelta, timezone
from app.db.database import SessionLocal
from app.db import models
from app.services.teltonika_parser import TeltonikaCodec8Parser
from app.services.push_service import send_web_push_sync
from app.websockets.manager import manager

logger = logging.getLogger(__name__)

# Caché en memoria de la última telemetría recibida por (vehiculo_id, dispositivo_id),
# para reflejar ignición (Motor ON/OFF), voltajes, batería interna y alertas en tiempo real
# incluso cuando el GPS está bajo techo (0 satélites) sin pisar la última coordenada válida.
LATEST_LIVE_TELEMETRY = {}
# Cooldown por vehículo para notificación simple de encendido en Modo Resguardo (evita spam cada 10s)
RESGUARDO_IGNITION_NOTIFIED_AT = {}
# Cooldown de 10 minutos (600 s) por vehículo para avisos informativos de exceso de velocidad (cero spam)
SPEED_ALERT_COOLDOWN_SECONDS = 600
# Registro de sockets TCP activos por IMEI para envío inmediato de comandos Codec 12 (corte/restauración motor DOUT1)
ACTIVE_TCP_WRITERS = {}
PENDING_CODEC12_FUTURES = {}


def _mark_codec12_confirmed_in_db(dispositivo_id: int, response_text: str):
    """Marca en BD el último comando enviado/pendiente como confirmado con la respuesta del GPS."""
    try:
        with SessionLocal() as db:
            cmd = (
                db.query(models.ComandoGPS)
                .filter(
                    models.ComandoGPS.dispositivo_id == dispositivo_id,
                    models.ComandoGPS.estado.in_(["enviado", "pendiente"]),
                )
                .order_by(models.ComandoGPS.created_at.desc())
                .first()
            )
            if not cmd:
                return None
            cmd.estado = "confirmado"
            cmd.respuesta_gps = (response_text or "OK")[:250]
            cmd.executed_at = datetime.utcnow()
            veh = db.query(models.Vehiculo).filter_by(id=cmd.vehiculo_id).first()
            if veh:
                veh.motor_cortado = cmd.accion == "apagar_motor"
            db.commit()
            return {
                "empresa_id": veh.empresa_id if veh else None,
                "vehiculo_id": cmd.vehiculo_id,
                "comando_id": cmd.id,
                "motor_cortado": bool(veh.motor_cortado) if veh else (cmd.accion == "apagar_motor"),
                "respuesta_gps": cmd.respuesta_gps,
            }
    except Exception as exc:
        print(f"[TCP CODEC12 WARN] Error actualizando comando confirmado: {exc}", flush=True)
        return None


def _get_pending_commands_for_device(dispositivo_id: int):
    try:
        with SessionLocal() as db:
            rows = (
                db.query(models.ComandoGPS)
                .filter(
                    models.ComandoGPS.dispositivo_id == dispositivo_id,
                    models.ComandoGPS.estado == "pendiente",
                )
                .order_by(models.ComandoGPS.created_at.asc())
                .all()
            )
            items = [(r.id, r.comando) for r in rows]
            if rows:
                for r in rows:
                    r.estado = "enviado"
                db.commit()
            return items
    except Exception as exc:
        print(f"[TCP CODEC12 WARN] Error leyendo comandos pendientes: {exc}", flush=True)
        return []


def send_codec12_command_sync(imei: str, command: str, timeout: float = 4.0):
    """
    Envía un comando Teltonika Codec 12 por el socket TCP activo del IMEI (sin gastar SMS).
    Retorna tupla (estado, respuesta_gps):
      - ('confirmado', 'DOUT1:1') si el GPS respondió en vivo
      - ('enviado', None) si se despachó por TCP activo sin esperar ACK inmediato
      - ('pendiente', None) si el GPS no tiene socket TCP abierto ahora (se enviará al reconectar)
    """
    entry = ACTIVE_TCP_WRITERS.get(imei)
    if not entry:
        return ("pendiente", None)
    writer, loop = entry
    if writer.is_closing() or loop.is_closed():
        ACTIVE_TCP_WRITERS.pop(imei, None)
        return ("pendiente", None)

    packet = TeltonikaCodec8Parser.encode_codec12_command(command)

    async def _send_and_wait():
        fut = loop.create_future()
        PENDING_CODEC12_FUTURES[imei] = fut
        try:
            writer.write(packet)
            await writer.drain()
            try:
                resp = await asyncio.wait_for(fut, timeout=timeout)
                return ("confirmado", resp)
            except asyncio.TimeoutError:
                return ("enviado", None)
        except Exception as exc:
            print(f"[TCP CODEC12] Error enviando comando a IMEI {imei}: {exc}", flush=True)
            return ("pendiente", None)
        finally:
            if PENDING_CODEC12_FUTURES.get(imei) is fut:
                PENDING_CODEC12_FUTURES.pop(imei, None)

    try:
        future = asyncio.run_coroutine_threadsafe(_send_and_wait(), loop)
        return future.result(timeout=timeout + 2.0)
    except Exception:
        return ("pendiente", None)


def _haversine_meters(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    earth_r = 6371000.0
    d_lat = math.radians(lat2 - lat1)
    d_lon = math.radians(lon2 - lon1)
    a = (
        math.sin(d_lat / 2.0) ** 2
        + math.cos(math.radians(lat1)) * math.cos(math.radians(lat2)) * math.sin(d_lon / 2.0) ** 2
    )
    return 2.0 * earth_r * math.asin(min(1.0, math.sqrt(a)))

async def run_in_thread(func, *args, **kwargs):
    return await asyncio.to_thread(func, *args, **kwargs)

def verify_imei_in_db(imei: str):
    with SessionLocal() as db:
        device = db.query(models.Dispositivo).filter_by(imei=imei, activo=True).with_for_update().first()
        if not device:
            return None
        device.ultima_conexion = datetime.utcnow()
        device_id, owner_id = device.id, device.empresa_id
        db.commit()
        return device_id, owner_id


def save_records_to_db(dispositivo_id: int, imei: str, records: list[dict]):
    received_lecturas = []
    panic_alert_id = None
    speed_alert_info = None
    sabotage_alert_info = None
    crash_alert_info = None
    jammer_alert_info = None
    resguardo_alerts = []
    resguardo_ignition_notice = None

    with SessionLocal() as db:
        device = db.query(models.Dispositivo).filter_by(
            id=dispositivo_id, imei=imei, activo=True,
        ).with_for_update().first()
        if not device:
            return None

        now_utc = datetime.utcnow()
        device.ultima_conexion = now_utc
        # A device lock coordinates assignment changes with writes from existing sockets.
        candidates = db.query(models.Vehiculo).filter_by(dispositivo_id=device.id, activo=True).limit(2).all()
        if len(candidates) != 1 or candidates[0].empresa_id != device.empresa_id:
            owner_id = device.empresa_id
            db.commit()
            return {"empresa_id": owner_id, "vehiculo_id": None, "lectura": None}

        vehiculo = candidates[0]
        vehiculo_id = vehiculo.id
        limite_velocidad = (vehiculo.empresa.limite_velocidad if vehiculo.empresa else None) or 90
        has_panic_button_enabled = device.tiene_boton_panico is not False
        is_5pin_920_model = (device.modelo or "").strip().upper() in {"FMC920", "FMB920"}
        prev_live_snapshot = LATEST_LIVE_TELEMETRY.get((vehiculo_id, dispositivo_id)) or {}
        batch_had_normal_power = bool(prev_live_snapshot.get("had_normal_power"))
        last_valid_lat = prev_live_snapshot.get("latitud")
        last_valid_lng = prev_live_snapshot.get("longitud")
        last_valid_ts = prev_live_snapshot.get("timestamp_dt")
        if last_valid_lat is None or last_valid_lng is None or (last_valid_lat == 0 and last_valid_lng == 0):
            last_db_pos = db.query(
                models.LecturaGPS.latitud,
                models.LecturaGPS.longitud,
                models.LecturaGPS.timestamp,
            ).filter(
                models.LecturaGPS.vehiculo_id == vehiculo_id,
                (models.LecturaGPS.latitud != 0) | (models.LecturaGPS.longitud != 0)
            ).order_by(models.LecturaGPS.timestamp.desc()).first()
            if last_db_pos:
                last_valid_lat, last_valid_lng, last_valid_ts = last_db_pos[0], last_db_pos[1], last_db_pos[2]
        # Identificar el último índice del lote que tiene posición GPS válida antigua (caché flash)
        # para distinguir entre registros históricos viejos sin fix y paquetes EN VIVO bajo techo con reloj RTC desincronizado.
        last_old_valid_idx = -1
        for idx_chk, rec_chk in enumerate(records):
            ts_chk = rec_chk.get("timestamp")
            if ts_chk is not None and ts_chk.tzinfo is not None:
                ts_chk = ts_chk.astimezone(timezone.utc).replace(tzinfo=None)
            pos_chk = (
                int(rec_chk.get("satellites", 0) or 0) >= 4
                and -90 <= rec_chk.get("latitude", 0) <= 90 and -180 <= rec_chk.get("longitude", 0) <= 180
                and (rec_chk.get("latitude", 0) != 0 or rec_chk.get("longitude", 0) != 0)
            )
            if pos_chk and ts_chk is not None and (now_utc - ts_chk).total_seconds() > 600:
                last_old_valid_idx = idx_chk

        live_received_lecturas = []
        for idx, r in enumerate(records):
            raw_ts = r["timestamp"]
            ts = raw_ts
            if ts is not None and ts.tzinfo is not None:
                ts = ts.astimezone(timezone.utc).replace(tzinfo=None)

            io_dict = r.get('io_dict') or {}
            sats = int(r.get("satellites", 0) or 0)
            hdop_raw = io_dict.get(182)
            # AVL ID 182 = GNSS HDOP (x10). Ej: 12 => 1.2 (excelente), >45 => >4.5 (rebote severo bajo techo/concreto).
            hdop_ok = (hdop_raw is None) or (int(hdop_raw) <= 0) or (int(hdop_raw) <= 45)
            posicion_valida = (
                sats >= 4
                and hdop_ok
                and -90 <= r["latitude"] <= 90 and -180 <= r["longitude"] <= 180
                and (r["latitude"] != 0 or r["longitude"] != 0)
            )

            # Si es un paquete EN VIVO bajo techo (0 satélites / sin fix) que no está enterrado en medio
            # de una descarga antigua de memoria flash, y su reloj RTC está desincronizado (> 5 min de desfase
            # o año < 2025, típico cuando el equipo estuvo apagado días/semanas sin fix GNSS aún),
            # normalizamos su timestamp a now_utc para reflejar de inmediato Motor ON/OFF y voltaje reales.
            is_live_no_fix = (not posicion_valida) and (idx > last_old_valid_idx)
            if is_live_no_fix and (ts is None or ts.year < 2025 or abs((now_utc - ts).total_seconds()) > 300):
                ts = now_utc

            # Tras una reasignación de GPS no atribuimos registros históricos capturados antes de la asignación.
            if vehiculo.gps_asignado_at and (ts is None or ts < vehiculo.gps_asignado_at):
                continue
            if ts is None or ts.year < 2025:
                ts = now_utc

            # Un paquete con más de 10 minutos de antigüedad es memoria flash histórica (caché de días/meses atrás):
            # se guarda en lecturas_gps para preservar el Historial de Rutas, pero JAMÁS dispara alertas en vivo
            # ni sobreescribe el estado actual (Motor ON/OFF) con datos viejos.
            is_historical_buffered = (now_utc - ts).total_seconds() > 600

            bateria_ext_v = r.get('bateria_ext')
            bateria_int_v = r.get('bateria_int')
            bateria_pct = r.get('bateria_porcentaje')
            # En modelos de 5 pines (FMC920/FMB920) el SOS entra por AIN1 (AVL ID 9 >= 8000mV);
            # en modelos de 12 pines (FMC130/FMC150/FMC650) solo por DIN2 (AVL ID 2), dejando AIN1 libre para sensores.
            raw_panic = bool(r.get('boton_panico')) or (is_5pin_920_model and bool(r.get('boton_panico_ain1')))
            is_panic_triggered = raw_panic and has_panic_button_enabled

            eff_lat = r["latitude"]
            eff_lng = r["longitude"]
            eff_speed = int(r.get("speed") or 0)
            if posicion_valida:
                # Filtro Anti-Drift / Anti-Telaraña bajo techo (cocheras / edificios de concreto):
                # Si el acelerómetro Teltonika (AVL 240=0) confirma que el equipo está inmóvil (sin remolque),
                # congelamos la última coordenada válida en vez de guardar rebotes multipath ni picos Doppler.
                is_towing_raw = bool(r.get("remolque_towing")) or bool(io_dict.get(246))
                has_movement_io = (240 in io_dict)
                movement_zero = has_movement_io and (int(io_dict.get(240) or 0) == 0)
                is_chronological_live = (not is_historical_buffered) and (last_valid_ts is None or ts >= last_valid_ts)
                if (
                    is_chronological_live
                    and last_valid_lat is not None
                    and last_valid_lng is not None
                    and (last_valid_lat != 0 or last_valid_lng != 0)
                ):
                    jump_m = _haversine_meters(last_valid_lat, last_valid_lng, eff_lat, eff_lng)
                    dt_prev_s = abs((ts - last_valid_ts).total_seconds()) if last_valid_ts else 999999.0
                    clean_open_sky_reloc = (
                        (
                            sats >= 10
                            and hdop_raw is not None
                            and 0 < int(hdop_raw) <= 12
                            and jump_m > 50
                            and dt_prev_s > 600
                        )
                        or (jump_m > 600 and dt_prev_s > 300)
                    )
                    within_indoor_cone = (jump_m <= 600) or (dt_prev_s <= 180)
                    stationary_indoor_drift = (
                        movement_zero
                        and eff_speed == 0
                        and not is_towing_raw
                        and jump_m > 0
                        and within_indoor_cone
                        and not clean_open_sky_reloc
                    )
                    indoor_doppler_ghost = (
                        movement_zero
                        and (not r.get("ignicion"))
                        and 0 < eff_speed <= 15
                        and not is_towing_raw
                        and sats < 8
                        and within_indoor_cone
                        and not clean_open_sky_reloc
                    )
                    fallback_weak_drift = (
                        (not has_movement_io)
                        and eff_speed == 0
                        and not is_towing_raw
                        and sats < 6
                        and jump_m > 30
                        and 0 < dt_prev_s <= 120
                    )
                    if stationary_indoor_drift or indoor_doppler_ghost or fallback_weak_drift:
                        eff_lat = last_valid_lat
                        eff_lng = last_valid_lng
                        if indoor_doppler_ghost:
                            eff_speed = 0
                    else:
                        last_valid_lat = eff_lat
                        last_valid_lng = eff_lng
                        last_valid_ts = ts
                elif is_chronological_live:
                    last_valid_lat = eff_lat
                    last_valid_lng = eff_lng
                    last_valid_ts = ts

            alert_lat = eff_lat if posicion_valida else (last_valid_lat if last_valid_lat is not None else eff_lat)
            alert_lng = eff_lng if posicion_valida else (last_valid_lng if last_valid_lng is not None else eff_lng)
            lectura = models.LecturaGPS(
                vehiculo_id=vehiculo_id,
                latitud=eff_lat,
                longitud=eff_lng,
                velocidad=eff_speed,
                ignicion=r['ignicion'],
                boton_panico=is_panic_triggered,
                bateria_ext=bateria_ext_v,
                bateria_int=bateria_int_v,
                bateria_porcentaje=bateria_pct,
                timestamp=ts
            )
            if posicion_valida:
                db.add(lectura)
            received_lecturas.append((lectura, posicion_valida, is_historical_buffered))
            if not is_historical_buffered:
                live_received_lecturas.append((lectura, posicion_valida))

            # Los registros históricos recuperados de memoria flash (> 10 min de antigüedad) NO disparan alertas en vivo
            if is_historical_buffered:
                continue
            
            # 1. Panic button check (respeta si el dispositivo tiene habilitado botón de pánico)
            if is_panic_triggered:
                # Deduplication: check if there's already an active 'pendiente' panic alert for this vehicle
                alerta_existente = db.query(models.AlertaPanico).filter(
                    models.AlertaPanico.vehiculo_id == vehiculo_id,
                    models.AlertaPanico.estado == 'pendiente',
                    models.AlertaPanico.tipo == 'panico'
                ).order_by(models.AlertaPanico.fecha_hora.desc()).first()

                if not alerta_existente:
                    alerta = models.AlertaPanico(
                        vehiculo_id=vehiculo_id,
                        latitud=alert_lat,
                        longitud=alert_lng,
                        estado='pendiente',
                        tipo='panico',
                        fecha_hora=ts
                    )
                    db.add(alerta)
                    db.flush()
                    panic_alert_id = alerta.id
                else:
                    alerta_existente.latitud = alert_lat
                    alerta_existente.longitud = alert_lng
                    alerta_existente.fecha_hora = ts
                    panic_alert_id = alerta_existente.id

            # 2. Exceso de velocidad informativo (> limite_velocidad configurado por empresa/usuario)
            # Solo avisa 1 vez cada 10 minutos por vehículo (sin pedir "Atender"); si sigue superando dentro de
            # los 10 min, actualiza silenciosamente la velocidad máxima alcanzada sin enviar spam.
            curr_speed = eff_speed
            if curr_speed > limite_velocidad:
                cooldown_cutoff = ts - timedelta(seconds=SPEED_ALERT_COOLDOWN_SECONDS)
                alerta_speed_reciente = db.query(models.AlertaPanico).filter(
                    models.AlertaPanico.vehiculo_id == vehiculo_id,
                    models.AlertaPanico.tipo == 'exceso_velocidad',
                    models.AlertaPanico.fecha_hora >= cooldown_cutoff,
                ).order_by(models.AlertaPanico.fecha_hora.desc()).first()

                if not alerta_speed_reciente:
                    speed_obs = f"Aviso automático de exceso de velocidad (Límite: {limite_velocidad} km/h · Pico: {curr_speed} km/h)."
                    alerta_speed = models.AlertaPanico(
                        vehiculo_id=vehiculo_id,
                        latitud=alert_lat,
                        longitud=alert_lng,
                        estado='atendida',
                        tipo='exceso_velocidad',
                        velocidad=curr_speed,
                        fecha_hora=ts,
                        fecha_atencion=ts,
                        observaciones_atencion=speed_obs,
                    )
                    db.add(alerta_speed)
                    db.flush()
                    speed_alert_info = {
                        "alerta_id": alerta_speed.id,
                        "velocidad": curr_speed,
                        "limite": limite_velocidad,
                    }
                else:
                    # Dentro de la ventana de 10 min: actualizar silenciosamente el pico máximo sin volver a notificar
                    prev_peak = alerta_speed_reciente.velocidad or 0
                    if curr_speed > prev_peak:
                        alerta_speed_reciente.velocidad = curr_speed
                        alerta_speed_reciente.latitud = alert_lat
                        alerta_speed_reciente.longitud = alert_lng
                        alerta_speed_reciente.observaciones_atencion = (
                            f"Aviso automático de exceso de velocidad (Límite: {limite_velocidad} km/h · Pico: {curr_speed} km/h)."
                        )

            # 3. Sabotage / Main battery disconnect check
            # Vehicle battery is 12V / 24V. When thieves disconnect the battery (or switch off),
            # external voltage drops to 0V (or < 6.0V), or Teltonika Unplug Detection (AVL ID 252) fires.
            ext_mv = io_dict.get(66)
            unplug_flag = bool(r.get('unplug_sabotaje')) or bool(io_dict.get(252))
            is_sabotaje = False
            if unplug_flag:
                is_sabotaje = True
                if bateria_ext_v is not None and bateria_ext_v >= 6.0:
                    bateria_ext_v = 0.0
                    lectura.bateria_ext = 0.0
            elif ext_mv is not None and ext_mv < 6000:
                is_sabotaje = True
            elif bateria_ext_v is not None and bateria_ext_v < 6.0:
                is_sabotaje = True

            if is_sabotaje:
                # Find most recent sabotage alert for this vehicle
                ultima_alerta_sab = db.query(models.AlertaPanico).filter(
                    models.AlertaPanico.vehiculo_id == vehiculo_id,
                    models.AlertaPanico.tipo == 'sabotaje'
                ).order_by(models.AlertaPanico.fecha_hora.desc()).first()

                # Check if normal vehicle power (> 9.0V) was restored after that alert
                prev_live = LATEST_LIVE_TELEMETRY.get((vehiculo_id, dispositivo_id)) or {}
                power_restored_since_last_alert = True
                if ultima_alerta_sab:
                    has_restored_note = "Energía restablecida" in (ultima_alerta_sab.observaciones_atencion or "")
                    has_live_restored = batch_had_normal_power or bool(prev_live.get("had_normal_power"))
                    reading_with_power = db.query(models.LecturaGPS.id).filter(
                        models.LecturaGPS.vehiculo_id == vehiculo_id,
                        models.LecturaGPS.timestamp > ultima_alerta_sab.fecha_hora,
                        models.LecturaGPS.bateria_ext >= 9.0
                    ).first()
                    if not (has_restored_note or has_live_restored or reading_with_power):
                        power_restored_since_last_alert = False

                ext_val = bateria_ext_v if bateria_ext_v is not None else 0.0
                int_val = bateria_int_v if bateria_int_v is not None else 0.0
                obs = f"Corte de batería principal / Sabotaje. Voltaje ext: {ext_val}V. Bat interna: {int_val}V."

                # Only trigger a brand new alert and modal siren if power was restored or this is the first disconnect
                if power_restored_since_last_alert:
                    batch_had_normal_power = False
                    if prev_live:
                        prev_live["had_normal_power"] = False
                    alerta_sab = models.AlertaPanico(
                        vehiculo_id=vehiculo_id,
                        latitud=alert_lat,
                        longitud=alert_lng,
                        estado='pendiente',
                        tipo='sabotaje',
                        velocidad=curr_speed,
                        fecha_hora=ts,
                        observaciones_atencion=obs
                    )
                    db.add(alerta_sab)
                    db.flush()
                    # Trigger siren & modal ONLY once on initial disconnect
                    sabotage_alert_info = {
                        "alerta_id": alerta_sab.id,
                        "bateria_ext": ext_val,
                        "bateria_int": int_val,
                        "bateria_porcentaje": bateria_pct
                    }
                else:
                    # Ongoing power cut: if alert is still pending (unattended), update timestamp and re-notify
                    if ultima_alerta_sab and ultima_alerta_sab.estado == 'pendiente':
                        ultima_alerta_sab.latitud = alert_lat
                        ultima_alerta_sab.longitud = alert_lng
                        ultima_alerta_sab.velocidad = curr_speed
                        ultima_alerta_sab.fecha_hora = ts
                        sabotage_alert_info = {
                            "alerta_id": ultima_alerta_sab.id,
                            "bateria_ext": ext_val,
                            "bateria_int": int_val,
                            "bateria_porcentaje": bateria_pct
                        }
                    # If it was marked as 'falsa_alarma' or 'atendida', respect operator resolution:
                    # do NOT reopen, do NOT re-trigger siren until power (>= 9V) is restored and cut again!
            elif bateria_ext_v is not None and bateria_ext_v >= 9.0:
                # Normal power restored: record note on most recent sabotage alert (even if already attended)
                batch_had_normal_power = True
                prev_live = LATEST_LIVE_TELEMETRY.get((vehiculo_id, dispositivo_id))
                if prev_live is not None:
                    prev_live["had_normal_power"] = True
                ultima_alerta_sab = db.query(models.AlertaPanico).filter(
                    models.AlertaPanico.vehiculo_id == vehiculo_id,
                    models.AlertaPanico.tipo == 'sabotaje'
                ).order_by(models.AlertaPanico.fecha_hora.desc()).first()
                if ultima_alerta_sab and "Energía restablecida" not in (ultima_alerta_sab.observaciones_atencion or ""):
                    ts_peru = ts - timedelta(hours=5)
                    ultima_alerta_sab.observaciones_atencion = (
                        (ultima_alerta_sab.observaciones_atencion or "") +
                        f" | Energía restablecida ({bateria_ext_v}V a las {ts_peru.strftime('%H:%M:%S')} Hora Perú)"
                    ).strip(" | ")

            # 4. Modo Resguardo 100% INDIVIDUAL por usuario (UsuarioResguardo)
            active_resguardos = (
                db.query(models.UsuarioResguardo, models.Usuario)
                .join(models.Usuario, models.UsuarioResguardo.usuario_id == models.Usuario.id)
                .filter(
                    models.UsuarioResguardo.vehiculo_id == vehiculo_id,
                    models.UsuarioResguardo.activo == True,
                    models.Usuario.activo == True,
                )
                .all()
            )
            if active_resguardos:
                # 4a. Encendido de motor -> SOLO cuando pasa de OFF a ON después de activar el escudo (cero falsos avisos)
                # Persistimos `encendido_pendiente_at` en BD para que, incluso si el celular estuvo bloqueado o sin WebSocket,
                # al abrir la App aparezca inmediatamente el aviso "¿Fuiste tú?" hasta que el usuario responda.
                ign_target_users = []
                for ur, usr in active_resguardos:
                    if not r.get("ignicion"):
                        # Si se apaga el motor mientras está armado, ya queda listo para detectar el próximo encendido
                        if ur.ignicion_al_activar:
                            ur.ignicion_al_activar = False
                    elif not ur.ignicion_al_activar:
                        has_pending_unauth = (
                            db.query(models.AlertaPanico.id)
                            .filter(
                                models.AlertaPanico.vehiculo_id == vehiculo_id,
                                models.AlertaPanico.usuario_objetivo_id == usr.id,
                                models.AlertaPanico.tipo == "encendido_no_autorizado",
                                models.AlertaPanico.estado == "pendiente",
                            )
                            .first()
                            is not None
                        )
                        if has_pending_unauth:
                            if ur.encendido_pendiente_at is not None:
                                ur.encendido_pendiente_at = None
                            continue
                        if ur.encendido_pendiente_at is None:
                            ur.encendido_pendiente_at = now_utc
                        cooldown_key = (usr.id, vehiculo_id)
                        last_ign_notice = RESGUARDO_IGNITION_NOTIFIED_AT.get(cooldown_key)
                        if not last_ign_notice or (now_utc - last_ign_notice).total_seconds() >= 180:
                            RESGUARDO_IGNITION_NOTIFIED_AT[cooldown_key] = now_utc
                            ign_target_users.append(usr.id)

                if ign_target_users:
                    resguardo_ignition_notice = {
                        "vehiculo_id": vehiculo_id,
                        "placa": vehiculo.placa,
                        "latitud": alert_lat,
                        "longitud": alert_lng,
                        "fecha_hora": ts.isoformat() + "Z",
                        "target_user_ids": ign_target_users,
                    }

                # 4b. Movimiento/remolque real (salida del radio de 20m, velocidad >= 3 km/h con motor OFF, o Towing 246).
                # DEBE evaluarse INCLUSO si la batería principal está desconectada (ext = 0V), porque un ladrón
                # puede cortar la batería y llevarse la unidad; solo evitamos doble alerta de inclinación en el instante
                # exacto de desenchufar estando completamente inmóvil dentro del perímetro.
                is_towing = bool(r.get("remolque_towing")) or bool(io_dict.get(246))
                is_moving_off = (not r.get("ignicion")) and (curr_speed >= 3)
                just_unplugged_stationary = bool(sabotage_alert_info) and not is_moving_off
                for ur, usr in active_resguardos:
                    left_zone = False
                    d_m = 0.0
                    if posicion_valida and ur.lat is not None and ur.lng is not None:
                        radio_m = float(ur.radio_m or 20)
                        d_m = _haversine_meters(ur.lat, ur.lng, eff_lat, eff_lng)
                        if d_m > radio_m:
                            left_zone = True
                    effective_towing = is_towing and not (just_unplugged_stationary and not left_zone)
                    if not (effective_towing or is_moving_off or left_zone):
                        continue

                    motivo = (
                        f"Vehículo desplazado {int(d_m)}m fuera del perímetro seguro ({int(ur.radio_m or 20)}m)"
                        if left_zone
                        else (
                            "Remolque / inclinación detectada con motor apagado"
                            if effective_towing
                            else f"Movimiento detectado ({curr_speed} km/h) con motor apagado en Modo Resguardo"
                        )
                    )
                    existing_mov = db.query(models.AlertaPanico).filter(
                        models.AlertaPanico.vehiculo_id == vehiculo_id,
                        models.AlertaPanico.usuario_objetivo_id == usr.id,
                        models.AlertaPanico.estado == "pendiente",
                        models.AlertaPanico.tipo == "movimiento_resguardo",
                    ).order_by(models.AlertaPanico.fecha_hora.desc()).first()
                    if not existing_mov:
                        alerta_mov = models.AlertaPanico(
                            vehiculo_id=vehiculo_id,
                            usuario_objetivo_id=usr.id,
                            latitud=alert_lat,
                            longitud=alert_lng,
                            estado="pendiente",
                            tipo="movimiento_resguardo",
                            velocidad=curr_speed,
                            fecha_hora=ts,
                            observaciones_atencion=motivo,
                        )
                        db.add(alerta_mov)
                        db.flush()
                        mov_alert_id = alerta_mov.id
                    else:
                        existing_mov.latitud = alert_lat
                        existing_mov.longitud = alert_lng
                        existing_mov.fecha_hora = ts
                        existing_mov.observaciones_atencion = motivo
                        mov_alert_id = existing_mov.id
                    resguardo_alerts.append(
                        {
                            "alerta_id": mov_alert_id,
                            "tipo": "movimiento_resguardo",
                            "latitud": alert_lat,
                            "longitud": alert_lng,
                            "detalle": motivo,
                            "target_user_id": usr.id,
                        }
                    )

            # 5. Detección de Choque / Caída (Teltonika Crash Detection - AVL ID 247)
            # Solo acepta impacto real (AVL 247 en {1, 6}) y descarta paquetes de Crash Trace (247 en {2,3,4,5} o AVL 257).
            # Incluye cooldown de 3 minutos (incluso si ya fue atendida o marcada como falsa alarma) para evitar bucles.
            crash_val = io_dict.get(247)
            is_crash_trace_chunk = (257 in io_dict) or (isinstance(crash_val, (int, float)) and int(crash_val) in (2, 3, 4, 5))
            is_crash = (
                not is_crash_trace_chunk
                and (
                    bool(r.get("crash_detectado"))
                    or (isinstance(crash_val, (int, float)) and int(crash_val) in (1, 6))
                )
            )
            if is_crash:
                crash_cooldown_cutoff = ts - timedelta(minutes=3)
                recent_crash = db.query(models.AlertaPanico).filter(
                    models.AlertaPanico.vehiculo_id == vehiculo_id,
                    models.AlertaPanico.tipo == "choque",
                    models.AlertaPanico.fecha_hora >= crash_cooldown_cutoff,
                ).order_by(models.AlertaPanico.fecha_hora.desc()).first()
                existing_pending_crash = db.query(models.AlertaPanico).filter(
                    models.AlertaPanico.vehiculo_id == vehiculo_id,
                    models.AlertaPanico.estado == "pendiente",
                    models.AlertaPanico.tipo == "choque",
                ).order_by(models.AlertaPanico.fecha_hora.desc()).first()

                if not recent_crash and not existing_pending_crash:
                    crash_obs = (
                        f"Impacto fuerte / posible choque o caída detectado por acelerómetro GPS "
                        f"(velocidad al impacto: {curr_speed} km/h)."
                    )
                    alerta_crash = models.AlertaPanico(
                        vehiculo_id=vehiculo_id,
                        latitud=alert_lat,
                        longitud=alert_lng,
                        estado="pendiente",
                        tipo="choque",
                        velocidad=curr_speed,
                        fecha_hora=ts,
                        observaciones_atencion=crash_obs,
                    )
                    db.add(alerta_crash)
                    db.flush()
                    crash_alert_info = {
                        "alerta_id": alerta_crash.id,
                        "velocidad": curr_speed,
                        "latitud": alert_lat,
                        "longitud": alert_lng,
                        "detalle": crash_obs,
                    }
                elif existing_pending_crash:
                    # Ya existe una alerta pendiente: actualizar posición silenciosamente sin disparar bucle de sirena
                    existing_pending_crash.latitud = alert_lat
                    existing_pending_crash.longitud = alert_lng
                    existing_pending_crash.velocidad = curr_speed

            # 6. Anti-Jammer RF 24/7 por defecto (Teltonika Network Jamming - AVL ID 249 == 1)
            # Funciona siempre sin necesidad de activar el escudo y sin duplicarse; notifica a la cuenta dueña del vehículo.
            is_jamming = bool(r.get("jamming_detectado")) or bool(io_dict.get(249))
            if is_jamming:
                existing_jam = db.query(models.AlertaPanico).filter(
                    models.AlertaPanico.vehiculo_id == vehiculo_id,
                    models.AlertaPanico.usuario_objetivo_id.is_(None),
                    models.AlertaPanico.estado == "pendiente",
                    models.AlertaPanico.tipo == "jammer",
                ).order_by(models.AlertaPanico.fecha_hora.desc()).first()
                jam_obs = "Interferencia RF / posible inhibidor de señal (Jammer) detectado por el GPS (vigilancia 24/7)."
                if not existing_jam:
                    alerta_jam = models.AlertaPanico(
                        vehiculo_id=vehiculo_id,
                        latitud=alert_lat,
                        longitud=alert_lng,
                        estado="pendiente",
                        tipo="jammer",
                        velocidad=curr_speed,
                        fecha_hora=ts,
                        observaciones_atencion=jam_obs,
                    )
                    db.add(alerta_jam)
                    db.flush()
                    jammer_alert_info = {
                        "alerta_id": alerta_jam.id,
                        "tipo": "jammer",
                        "latitud": alert_lat,
                        "longitud": alert_lng,
                        "detalle": "Interferencia / posible inhibidor de señal (Jammer) detectado.",
                    }
                else:
                    existing_jam.latitud = alert_lat
                    existing_jam.longitud = alert_lng
                    existing_jam.fecha_hora = ts
                    jammer_alert_info = {
                        "alerta_id": existing_jam.id,
                        "tipo": "jammer",
                        "latitud": alert_lat,
                        "longitud": alert_lng,
                        "detalle": "Interferencia / posible inhibidor de señal (Jammer) detectado.",
                    }
                
        has_pending_sab = db.query(models.AlertaPanico.id).filter(
            models.AlertaPanico.vehiculo_id == vehiculo_id,
            models.AlertaPanico.estado == 'pendiente',
            models.AlertaPanico.tipo == 'sabotaje'
        ).first() is not None

        result = {
            "empresa_id": vehiculo.empresa_id,
            "vehiculo_id": vehiculo_id,
            "placa": vehiculo.placa,
            "conductor": vehiculo.conductor.nombre if vehiculo.conductor else "Sin conductor asignado",
            "limite_velocidad": limite_velocidad,
            "panic_alert_id": panic_alert_id,
            "speed_alert_info": speed_alert_info,
            "sabotage_alert_info": sabotage_alert_info,
            "crash_alert_info": crash_alert_info,
            "jammer_alert_info": jammer_alert_info,
            "resguardo_alerts": resguardo_alerts,
            "resguardo_alert_info": resguardo_alerts[-1] if resguardo_alerts else None,
            "resguardo_ignition_notice": resguardo_ignition_notice,
            "lectura": None,
        }
        if live_received_lecturas:
            # Usar siempre el registro EN VIVO más reciente para ignición, voltajes y velocidad,
            # tomando coordenadas del registro válido más reciente (sin pisar con historial viejo de caché).
            l = max(live_received_lecturas, key=lambda item: item[0].timestamp)[0]
            valid_pos_records = [item[0] for item in live_received_lecturas if item[1]]
            pos_lec = max(valid_pos_records, key=lambda item: item.timestamp) if valid_pos_records else None
            had_power_in_batch = any(
                (item[0].bateria_ext is not None and item[0].bateria_ext >= 9.0)
                for item in live_received_lecturas
            )
            prev_had_power = bool((LATEST_LIVE_TELEMETRY.get((vehiculo_id, dispositivo_id)) or {}).get("had_normal_power"))
            now_has_power = (l.bateria_ext is not None and l.bateria_ext >= 9.0) or (
                (had_power_in_batch or prev_had_power) and not (l.bateria_ext is not None and l.bateria_ext < 6.0)
            )
            result["lectura"] = {
                "latitud": pos_lec.latitud if pos_lec is not None else None,
                "longitud": pos_lec.longitud if pos_lec is not None else None,
                "velocidad": l.velocidad or 0,
                "ignicion": bool(l.ignicion),
                "boton_panico": bool(l.boton_panico),
                "bateria_ext": l.bateria_ext,
                "bateria_int": l.bateria_int,
                "bateria_porcentaje": l.bateria_porcentaje,
                "sabotaje": has_pending_sab and (l.bateria_ext is None or l.bateria_ext < 7.0),
                "online": True,
                "timestamp": l.timestamp.isoformat() + 'Z',
            }
            LATEST_LIVE_TELEMETRY[(vehiculo_id, dispositivo_id)] = {
                "latitud": pos_lec.latitud if pos_lec is not None else None,
                "longitud": pos_lec.longitud if pos_lec is not None else None,
                "velocidad": l.velocidad or 0,
                "ignicion": bool(l.ignicion),
                "boton_panico": bool(l.boton_panico),
                "bateria_ext": l.bateria_ext,
                "bateria_int": l.bateria_int,
                "bateria_porcentaje": l.bateria_porcentaje,
                "timestamp_dt": l.timestamp,
                "received_at": now_utc,
                "had_normal_power": now_has_power,
            }
        elif received_lecturas and (vehiculo_id, dispositivo_id) not in LATEST_LIVE_TELEMETRY:
            # Si el lote trajo SOLO registros históricos viejos (memoria flash) y no existe estado vivo más nuevo,
            # devolvemos el último registro histórico sin marcarlo online ni sobreescribir estado vivo.
            l = max(received_lecturas, key=lambda item: item[0].timestamp)[0]
            valid_pos_records = [item[0] for item in received_lecturas if item[1]]
            pos_lec = max(valid_pos_records, key=lambda item: item.timestamp) if valid_pos_records else None
            result["lectura"] = {
                "latitud": pos_lec.latitud if pos_lec is not None else None,
                "longitud": pos_lec.longitud if pos_lec is not None else None,
                "velocidad": l.velocidad or 0,
                "ignicion": False,
                "boton_panico": False,
                "bateria_ext": l.bateria_ext,
                "bateria_int": l.bateria_int,
                "bateria_porcentaje": l.bateria_porcentaje,
                "sabotaje": has_pending_sab and (l.bateria_ext is None or l.bateria_ext < 7.0),
                "online": abs((now_utc - l.timestamp).total_seconds()) <= 900,
                "timestamp": l.timestamp.isoformat() + 'Z',
            }
        db.commit()
        return result


async def handle_client(reader: asyncio.StreamReader, writer: asyncio.StreamWriter):
    addr = writer.get_extra_info('peername')
    logger.info(f"New connection from {addr}")
    print(f"[TCP] Nueva conexión desde {addr}", flush=True)
    imei = None
    
    try:
        # 1. Read IMEI packet: <2 bytes length> <length bytes ASCII string>
        imei_header = await asyncio.wait_for(reader.readexactly(2), timeout=15)
        imei_len = struct.unpack('>H', imei_header)[0]
        if imei_len != 15:
            writer.write(b'\x00')
            await writer.drain()
            return
        imei_body = await asyncio.wait_for(reader.readexactly(imei_len), timeout=15)
        imei_data = imei_header + imei_body
        
        imei = TeltonikaCodec8Parser.parse_imei(imei_data)
        if not imei:
            print(f"[TCP] Invalid IMEI received from {addr}", flush=True)
            writer.write(b'\x00')
            await writer.drain()
            writer.close()
            await writer.wait_closed()
            return
            
        # Verify in DB
        device_info = await run_in_thread(verify_imei_in_db, imei)
        if not device_info:
            print(f"[TCP] IMEI {imei} no registrado o inactivo en DB. Rechazando.", flush=True)
            writer.write(b'\x00')
            await writer.drain()
            writer.close()
            await writer.wait_closed()
            return
            
        logger.info("IMEI %s autenticado", imei)
        writer.write(b'\x01')
        await writer.drain()
        
        dispositivo_id, owner_id = device_info
        ACTIVE_TCP_WRITERS[imei] = (writer, asyncio.get_running_loop())
        manager.notify_sync(owner_id, {"type": "entity_updated", "entity": "dispositivos", "dispositivo_id": dispositivo_id})

        # 2. Receive AVL Data Loop with Streaming Buffer & Framing
        buffer = bytearray()
        
        while True:
            chunk = await reader.read(4096)
            if not chunk:
                print(f"[TCP] Conexión cerrada por el dispositivo {addr} (IMEI {imei})", flush=True)
                break
                
            buffer.extend(chunk)
            
            # Process all complete packets in buffer
            while len(buffer) >= 8:
                preamble = struct.unpack('>I', buffer[:4])[0]
                if preamble != 0:
                    # Synchronize stream: search for the next 0x00000000
                    idx = buffer.find(b'\x00\x00\x00\x00')
                    if idx != -1:
                        del buffer[:idx]
                        if len(buffer) < 8:
                            break
                    else:
                        del buffer[:-3]
                        break
                        
                data_length = struct.unpack('>I', buffer[4:8])[0]
                total_packet_len = 8 + data_length + 4 # 8 header + N data + 4 CRC
                
                if len(buffer) < total_packet_len:
                    # Packet incomplete, wait for remaining chunks from socket
                    break
                    
                packet_data = bytes(buffer[:total_packet_len])
                del buffer[:total_packet_len]
                
                try:
                    # Detectar respuestas Teltonika Codec 12 (0x0C) a comandos remotos (ej. setdigout 1 / 0)
                    if len(packet_data) > 8 and packet_data[8] == 0x0C:
                        c12_responses = TeltonikaCodec8Parser.parse_codec12_response(packet_data, verify_crc=True)
                        resp_text = " | ".join(c12_responses) if c12_responses else "OK"
                        print(f"[TCP CODEC12] Respuesta de IMEI {imei}: {resp_text}", flush=True)
                        waiting_fut = PENDING_CODEC12_FUTURES.get(imei)
                        if waiting_fut and not waiting_fut.done():
                            waiting_fut.set_result(resp_text)
                        confirmed_info = await run_in_thread(_mark_codec12_confirmed_in_db, dispositivo_id, resp_text)
                        if confirmed_info and confirmed_info.get("empresa_id"):
                            await manager.broadcast_flota(
                                confirmed_info["empresa_id"],
                                {
                                    "type": "motor_control_updated",
                                    "entity": "vehiculos",
                                    "vehiculo_id": confirmed_info["vehiculo_id"],
                                    "motor_cortado": confirmed_info["motor_cortado"],
                                    "respuesta_gps": confirmed_info["respuesta_gps"],
                                },
                            )
                        continue

                    # Parse packet and verify CRC-16
                    records = TeltonikaCodec8Parser.parse_avl_data(packet_data, verify_crc=True)
                    
                    if not records:
                        writer.write(TeltonikaCodec8Parser.generate_ack(0))
                        await writer.drain()
                        continue

                    update = await run_in_thread(save_records_to_db, dispositivo_id, imei, records)
                    if update is None:
                        return
                    writer.write(TeltonikaCodec8Parser.generate_ack(len(records)))
                    await writer.drain()

                    # Despachar comandos Codec 12 en cola justo después del AVL ACK (ventana abierta garantizada en FMC130/FMC920)
                    queued_cmds = await run_in_thread(_get_pending_commands_for_device, dispositivo_id)
                    for _cmd_id, cmd_str in queued_cmds:
                        try:
                            pkt = TeltonikaCodec8Parser.encode_codec12_command(cmd_str)
                            writer.write(pkt)
                            await writer.drain()
                            print(f"[TCP CODEC12] Comando en cola enviado tras AVL ACK a IMEI {imei}: {cmd_str}", flush=True)
                        except Exception as exc:
                            print(f"[TCP CODEC12 WARN] No se pudo enviar cola a {imei}: {exc}", flush=True)

                    empresa_id = update["empresa_id"]
                    vehiculo_id = update["vehiculo_id"]
                    latest_record = update["lectura"]
                    if vehiculo_id is None:
                        manager.notify_sync(empresa_id, {"type": "entity_updated", "entity": "dispositivos", "dispositivo_id": dispositivo_id})
                    if latest_record:
                        placa = update["placa"]
                        conductor = update["conductor"]
                        limite_velocidad = update["limite_velocidad"]
                        panic_alert_id = update["panic_alert_id"]
                        speed_alert_info = update["speed_alert_info"]
                        sabotage_alert_info = update["sabotage_alert_info"]
                        crash_alert_info = update.get("crash_alert_info")
                        jammer_alert_info = update.get("jammer_alert_info")
                        resguardo_alerts = update.get("resguardo_alerts") or []
                        resguardo_ignition_notice = update.get("resguardo_ignition_notice")
                        broadcast_msg = {
                            "type": "telemetria",
                            "vehiculo_id": vehiculo_id,
                            "dispositivo_id": dispositivo_id,
                            "placa": placa,
                            "conductor": conductor,
                            "limite_velocidad": limite_velocidad,
                            "data": latest_record
                        }
                        await manager.broadcast_flota(empresa_id, broadcast_msg)
                        
                        if panic_alert_id:
                            panic_msg = {
                                "type": "panic_alert",
                                "alerta_id": panic_alert_id,
                                "vehiculo_id": vehiculo_id,
                                "placa": placa,
                                "conductor": conductor,
                                "latitud": latest_record['latitud'],
                                "longitud": latest_record['longitud'],
                                "fecha_hora": latest_record['timestamp'],
                                "message": "¡Alerta de pánico recibida!"
                            }
                            await manager.broadcast_flota(empresa_id, panic_msg)
                            asyncio.create_task(
                                run_in_thread(
                                    send_web_push_sync,
                                    empresa_id,
                                    f"🔴 ¡BOTÓN DE PÁNICO SOS! ({placa})",
                                    f"Emergencia SOS activada en unidad {placa} ({conductor}). ¡Toque para ver ubicación y atender!",
                                    "/monitoreo",
                                    f"copai-panic-{vehiculo_id}",
                                    vehiculo_id=vehiculo_id,
                                    include_superadmins=True,
                                )
                            )

                        if speed_alert_info:
                            speed_msg = {
                                "type": "speed_alert",
                                "alerta_id": speed_alert_info['alerta_id'],
                                "vehiculo_id": vehiculo_id,
                                "placa": placa,
                                "conductor": conductor,
                                "velocidad": speed_alert_info['velocidad'],
                                "limite": speed_alert_info['limite'],
                                "latitud": latest_record['latitud'],
                                "longitud": latest_record['longitud'],
                                "fecha_hora": latest_record['timestamp'],
                                "message": f"¡Exceso de velocidad: {speed_alert_info['velocidad']} km/h! (Límite configurado: {speed_alert_info['limite']} km/h)"
                            }
                            await manager.broadcast_flota(empresa_id, speed_msg)
                            asyncio.create_task(
                                run_in_thread(
                                    send_web_push_sync,
                                    empresa_id,
                                    f"🟡 Exceso de velocidad ({placa})",
                                    f"{conductor} alcanzó {speed_alert_info['velocidad']} km/h (Límite: {speed_alert_info['limite']} km/h).",
                                    f"/monitoreo?vehiculo={vehiculo_id}",
                                    f"copai-speed-{vehiculo_id}",
                                    vehiculo_id=vehiculo_id,
                                    include_superadmins=True,
                                )
                            )

                        if sabotage_alert_info:
                            sabotage_msg = {
                                "type": "sabotage_alert",
                                "alerta_id": sabotage_alert_info['alerta_id'],
                                "vehiculo_id": vehiculo_id,
                                "placa": placa,
                                "conductor": conductor,
                                "bateria_ext": sabotage_alert_info['bateria_ext'],
                                "bateria_int": sabotage_alert_info['bateria_int'],
                                "bateria_porcentaje": sabotage_alert_info.get('bateria_porcentaje'),
                                "latitud": latest_record['latitud'],
                                "longitud": latest_record['longitud'],
                                "fecha_hora": latest_record['timestamp'],
                                "message": f"¡ALERTA DE SABOTAJE! Corte de energía / Batería principal desconectada en vehículo {placa} ({sabotage_alert_info['bateria_ext']}V)"
                            }
                            await manager.broadcast_flota(empresa_id, sabotage_msg)
                            asyncio.create_task(
                                run_in_thread(
                                    send_web_push_sync,
                                    empresa_id,
                                    f"🟠 ¡ALERTA DE SABOTAJE! ({placa})",
                                    f"CORTE DE BATERÍA ({sabotage_alert_info['bateria_ext']}V) en unidad {placa}. ¡Toque para ver ubicación y atender!",
                                    "/monitoreo",
                                    f"copai-sabotage-{vehiculo_id}",
                                    vehiculo_id=vehiculo_id,
                                    include_superadmins=True,
                                )
                            )

                        if crash_alert_info:
                            crash_msg = {
                                "type": "crash_alert",
                                "alerta_id": crash_alert_info["alerta_id"],
                                "vehiculo_id": vehiculo_id,
                                "placa": placa,
                                "conductor": conductor,
                                "velocidad": crash_alert_info["velocidad"],
                                "latitud": crash_alert_info["latitud"],
                                "longitud": crash_alert_info["longitud"],
                                "fecha_hora": latest_record["timestamp"],
                                "message": crash_alert_info["detalle"],
                            }
                            await manager.broadcast_flota(empresa_id, crash_msg)
                            asyncio.create_task(
                                run_in_thread(
                                    send_web_push_sync,
                                    empresa_id,
                                    f"💥 ¡POSIBLE CHOQUE / CAÍDA! ({placa})",
                                    f"Impacto fuerte detectado en unidad {placa} ({conductor}) a {crash_alert_info['velocidad']} km/h. ¡Toque para ver ubicación exacta!",
                                    "/monitoreo",
                                    f"copai-crash-{vehiculo_id}",
                                    vehiculo_id=vehiculo_id,
                                    include_superadmins=True,
                                )
                            )

                        if jammer_alert_info:
                            await manager.broadcast_flota(
                                empresa_id,
                                {
                                    "type": "resguardo_alert",
                                    "alerta_id": jammer_alert_info["alerta_id"],
                                    "vehiculo_id": vehiculo_id,
                                    "placa": placa,
                                    "conductor": conductor,
                                    "latitud": jammer_alert_info["latitud"],
                                    "longitud": jammer_alert_info["longitud"],
                                    "tipo": "jammer",
                                    "fecha_hora": latest_record["timestamp"],
                                    "message": jammer_alert_info["detalle"],
                                },
                            )
                            asyncio.create_task(
                                run_in_thread(
                                    send_web_push_sync,
                                    empresa_id,
                                    f"🟣 ¡POSIBLE JAMMER DETECTADO! ({placa})",
                                    f"{jammer_alert_info['detalle']} Unidad {placa}. ¡Toque para ver ubicación!",
                                    "/monitoreo?resguardo_alert=1",
                                    f"copai-jammer-{vehiculo_id}",
                                    vehiculo_id=vehiculo_id,
                                    include_superadmins=True,
                                )
                            )

                        if resguardo_ignition_notice:
                            # Notificación simple EXCLUSIVAMENTE a los usuarios que tienen SU propio escudo activo
                            for target_uid in resguardo_ignition_notice.get("target_user_ids", []):
                                await manager.broadcast_to_user(
                                    target_uid,
                                    {
                                        "type": "resguardo_ignition_notice",
                                        "vehiculo_id": vehiculo_id,
                                        "placa": placa,
                                        "conductor": conductor,
                                        "latitud": resguardo_ignition_notice["latitud"],
                                        "longitud": resguardo_ignition_notice["longitud"],
                                        "fecha_hora": resguardo_ignition_notice["fecha_hora"],
                                        "message": f"Tu vehículo {placa} fue encendido mientras Modo Resguardo estaba activo.",
                                    },
                                )
                                asyncio.create_task(
                                    run_in_thread(
                                        send_web_push_sync,
                                        empresa_id,
                                        f"🔑 Vehículo encendido ({placa})",
                                        f"Tu unidad {placa} acaba de encender el motor con Modo Resguardo activo. Toca para confirmar si fuiste tú.",
                                        f"/monitoreo?resguardo_ign={vehiculo_id}&placa={placa}",
                                        f"copai-resguardo-ign-{vehiculo_id}",
                                        target_user_id=target_uid,
                                    )
                                )

                        # Enviar alertas de Modo Resguardo EXCLUSIVAMENTE a cada usuario dueño de su escudo
                        dedup_resguardo = {}
                        for ra in resguardo_alerts:
                            dedup_resguardo[(ra["target_user_id"], ra["tipo"])] = ra
                        for ra in dedup_resguardo.values():
                            is_jam = ra["tipo"] == "jammer"
                            target_uid = ra["target_user_id"]
                            await manager.broadcast_to_user(
                                target_uid,
                                {
                                    "type": "resguardo_alert",
                                    "alerta_id": ra["alerta_id"],
                                    "vehiculo_id": vehiculo_id,
                                    "placa": placa,
                                    "conductor": conductor,
                                    "latitud": ra["latitud"],
                                    "longitud": ra["longitud"],
                                    "tipo": ra["tipo"],
                                    "fecha_hora": latest_record["timestamp"],
                                    "message": ra["detalle"],
                                },
                            )
                            asyncio.create_task(
                                run_in_thread(
                                    send_web_push_sync,
                                    empresa_id,
                                    f"🟣 {'¡POSIBLE JAMMER DETECTADO!' if is_jam else '¡MOVIMIENTO EN MODO RESGUARDO!'} ({placa})",
                                    f"{ra['detalle']} Unidad {placa}. ¡Toque para ver ubicación!",
                                    "/monitoreo?resguardo_alert=1",
                                    f"copai-resguardo-{vehiculo_id}",
                                    target_user_id=target_uid,
                                )
                            )
                    
                except ValueError as ve:
                    print(f"[TCP] Error de validación AVL desde {addr}: {ve}", flush=True)
                    # Even if validation fails on a corrupt packet, acknowledge 0 to request retransmit or flush
                    writer.write(b'\x00\x00\x00\x00')
                    await writer.drain()
                except Exception as e:
                    print(f"[TCP] Error inesperado procesando trama AVL de {addr}: {e}", flush=True)
                    break
                    
    except asyncio.CancelledError:
        pass
    except (asyncio.IncompleteReadError, asyncio.TimeoutError):
        logger.debug("Sesión Teltonika sin handshake completo: %s", addr)
    except ConnectionResetError:
        print(f"[TCP] Conexión reiniciada por el dispositivo {addr}", flush=True)
    except Exception as e:
        print(f"[TCP] Error en handle_client para {addr}: {e}", flush=True)
    finally:
        if imei and ACTIVE_TCP_WRITERS.get(imei, (None, None))[0] is writer:
            ACTIVE_TCP_WRITERS.pop(imei, None)
        print(f"[TCP] Cerrando socket para {addr}", flush=True)
        try:
            writer.close()
            await writer.wait_closed()
        except Exception:
            pass

async def start_tcp_server(host: str = '0.0.0.0', port: int = 5000):
    server = await asyncio.start_server(handle_client, host, port)
    addrs = ', '.join(str(sockets.getsockname()) for sockets in server.sockets)
    logger.info(f"Teltonika TCP Server listening on {addrs}")
    print(f"[TCP SERVER] Escuchando en {addrs}", flush=True)
    
    async with server:
        await server.serve_forever()
