from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session, joinedload
from sqlalchemy import String, cast
from typing import List, Optional
from datetime import datetime, timezone, timedelta

PERU_TZ = timezone(timedelta(hours=-5))


def parse_filter_to_naive_utc(raw_str: str, is_end: bool = False) -> datetime:
    """
    Convierte un parámetro ISO con o sin zona horaria a UTC naive (formato de MySQL).
    Si llega sin zona horaria (ej. '2026-11-07T11:15'), se interpreta estrictamente
    como Hora Oficial de Perú (America/Lima, UTC-05:00). Si is_end=True y viene
    solo con minutos ('HH:MM') o solo fecha ('YYYY-MM-DD'), se extiende hasta ':59.999999'.
    """
    s = raw_str.strip()
    is_date_only = len(s) == 10 and "T" not in s and " " not in s
    has_only_minutes = len(s) == 16 and ("T" in s or " " in s) and s.count(":") == 1
    dt = datetime.fromisoformat(s.replace("Z", "+00:00"))
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=PERU_TZ)
    if is_end:
        if is_date_only:
            dt = dt.replace(hour=23, minute=59, second=59, microsecond=999999)
        elif has_only_minutes or (dt.second == 0 and dt.microsecond == 0 and s.count(":") == 1):
            dt = dt.replace(second=59, microsecond=999999)
    return dt.astimezone(timezone.utc).replace(tzinfo=None)

from app.api.deps import get_db, get_current_user, get_allowed_empresa_ids, can_manage_empresa, get_allowed_vehiculo_ids, can_access_vehiculo
from app.db import models, schemas
from app.websockets.manager import manager
from app.services.gps_assignments import notify_vehicle_change, set_vehicle_device

router = APIRouter()


def _vehiculos_con_telemetria(query, db: Session, user_id: Optional[int] = None):
    from app.services.tcp_listener import LATEST_LIVE_TELEMETRY
    lectura = models.LecturaGPS
    vehiculo = models.Vehiculo
    ultima_id = db.query(lectura.id).filter(
        lectura.vehiculo_id == vehiculo.id,
        lectura.timestamp.is_not(None),
        lectura.latitud.between(-90, 90),
        lectura.longitud.between(-180, 180),
        (lectura.latitud != 0) | (lectura.longitud != 0),
    ).order_by(lectura.timestamp.desc(), lectura.id.desc()).limit(1).correlate(vehiculo).scalar_subquery()
    rows = query.options(
        joinedload(vehiculo.dispositivo), joinedload(vehiculo.conductor), joinedload(vehiculo.empresa)
    ).outerjoin(lectura, lectura.id == ultima_id).add_entity(lectura).all()
    all_vehicle_ids = [vehicle.id for vehicle, _ in rows]
    pending = set(db.query(models.AlertaPanico.vehiculo_id, models.AlertaPanico.tipo).filter(
        models.AlertaPanico.vehiculo_id.in_(all_vehicle_ids),
        models.AlertaPanico.estado == "pendiente",
        models.AlertaPanico.tipo.in_(["sabotaje", "panico"]),
    ).all()) if all_vehicle_ids else set()

    # Modo Resguardo 100% individual por usuario autenticado (jamás compartido entre usuarios ni con superadmin)
    user_resguardos = {}
    if user_id is not None and all_vehicle_ids:
        for r in db.query(models.UsuarioResguardo).filter(
            models.UsuarioResguardo.usuario_id == user_id,
            models.UsuarioResguardo.vehiculo_id.in_(all_vehicle_ids),
        ).all():
            user_resguardos[r.vehiculo_id] = r

    # Propietarios asignados por vehículo (para mostrar en ficha de empresa al Gerente / Superadmin)
    owners_by_veh = {}
    if all_vehicle_ids:
        owner_rows = (
            db.query(models.UsuarioVehiculo.vehiculo_id, models.Usuario.nombre)
            .join(models.Usuario, models.UsuarioVehiculo.usuario_id == models.Usuario.id)
            .filter(
                models.UsuarioVehiculo.vehiculo_id.in_(all_vehicle_ids),
                models.Usuario.activo.is_(True),
            )
            .all()
        )
        for vid_o, nombre_o in owner_rows:
            owners_by_veh.setdefault(int(vid_o), []).append(nombre_o)

    # Último usuario/fecha que ejecutó el bloqueo remoto activo (solo para vehículos con motor_cortado=True)
    cut_info_by_veh = {}
    cut_vids = [int(vehicle.id) for vehicle, _ in rows if getattr(vehicle, "motor_cortado", False)]
    if cut_vids:
        cut_cmds = (
            db.query(models.ComandoGPS)
            .options(joinedload(models.ComandoGPS.usuario))
            .filter(
                models.ComandoGPS.vehiculo_id.in_(cut_vids),
                models.ComandoGPS.accion == "apagar_motor",
            )
            .order_by(models.ComandoGPS.created_at.desc(), models.ComandoGPS.id.desc())
            .all()
        )
        for cmd in cut_cmds:
            vid_c = int(cmd.vehiculo_id)
            if vid_c not in cut_info_by_veh:
                cut_info_by_veh[vid_c] = (
                    cmd.usuario.nombre if cmd.usuario else None,
                    cmd.executed_at or cmd.created_at,
                )

    now = datetime.utcnow()
    result = []
    for vehicle, last in rows:
        data = schemas.VehiculoOut.model_validate(vehicle)
        data.propietarios_nombres = owners_by_veh.get(int(vehicle.id), [])
        if data.motor_cortado:
            cut_by, cut_at = cut_info_by_veh.get(int(vehicle.id), (None, None))
            data.motor_cortado_por = cut_by
            data.motor_cortado_at = cut_at
        else:
            data.motor_cortado_por = None
            data.motor_cortado_at = None
        my_resg = user_resguardos.get(vehicle.id)
        is_my_resg_on = bool(my_resg and my_resg.activo)
        data.modo_resguardo = is_my_resg_on
        data.resguardo_lat = my_resg.lat if is_my_resg_on else None
        data.resguardo_lng = my_resg.lng if is_my_resg_on else None
        data.resguardo_radio_m = (my_resg.radio_m or 20) if my_resg else 20
        data.resguardo_activado_at = my_resg.activado_at if is_my_resg_on else None
        if vehicle.empresa:
            data.empresa_nombre = vehicle.empresa.nombre
            data.empresa_limite_velocidad = vehicle.empresa.limite_velocidad or 90

        live_mem = None
        if vehicle.activo and vehicle.dispositivo_id:
            candidate = LATEST_LIVE_TELEMETRY.get((vehicle.id, vehicle.dispositivo_id))
            if candidate and candidate.get("timestamp_dt"):
                ts_dt = candidate["timestamp_dt"]
                if vehicle.gps_asignado_at is None or ts_dt >= vehicle.gps_asignado_at.replace(microsecond=0):
                    live_mem = candidate

        if last:
            live_received_recent = bool(
                live_mem
                and live_mem.get("received_at")
                and abs((now - live_mem["received_at"]).total_seconds()) <= 900
            )
            use_live = bool(live_mem and (live_received_recent or live_mem["timestamp_dt"] >= last.timestamp))
            eff_ts = live_mem["timestamp_dt"] if use_live else last.timestamp
            eff_vel = live_mem["velocidad"] if use_live else (last.velocidad or 0)
            eff_ign = live_mem["ignicion"] if use_live else bool(last.ignicion)
            eff_bat_ext = live_mem["bateria_ext"] if (use_live and live_mem["bateria_ext"] is not None) else last.bateria_ext
            eff_bat_int = live_mem["bateria_int"] if (use_live and live_mem["bateria_int"] is not None) else last.bateria_int
            eff_bat_pct = live_mem["bateria_porcentaje"] if (use_live and live_mem["bateria_porcentaje"] is not None) else last.bateria_porcentaje

            demo = vehicle.activo and vehicle.placa.startswith("DEMO-")
            online = demo or bool(
                vehicle.activo and vehicle.dispositivo and vehicle.dispositivo.activo
                and (vehicle.gps_asignado_at is None or eff_ts >= vehicle.gps_asignado_at.replace(microsecond=0))
                and (live_received_recent or abs((now - eff_ts).total_seconds()) <= 900)
            )
            data.ultima_lectura = schemas.LecturaGPSBase(
                latitud=last.latitud, longitud=last.longitud, timestamp=now if demo else eff_ts,
                velocidad=(eff_vel or 0) if online else 0,
                ignicion=online and bool(eff_ign),
                boton_panico=(vehicle.id, "panico") in pending,
                sabotaje=(vehicle.id, "sabotaje") in pending and (eff_bat_ext is None or eff_bat_ext < 7),
                bateria_ext=eff_bat_ext, bateria_int=eff_bat_int,
                bateria_porcentaje=eff_bat_pct, online=online,
            )
        elif live_mem:
            eff_ts = live_mem["timestamp_dt"]
            eff_bat_ext = live_mem.get("bateria_ext")
            live_received_recent = bool(
                live_mem.get("received_at")
                and abs((now - live_mem["received_at"]).total_seconds()) <= 900
            )
            online = bool(
                vehicle.activo and vehicle.dispositivo and vehicle.dispositivo.activo
                and (live_received_recent or abs((now - eff_ts).total_seconds()) <= 900)
            )
            data.ultima_lectura = schemas.LecturaGPSBase(
                latitud=live_mem.get("latitud"),
                longitud=live_mem.get("longitud"),
                timestamp=eff_ts,
                velocidad=(live_mem.get("velocidad") or 0) if online else 0,
                ignicion=online and bool(live_mem.get("ignicion")),
                boton_panico=(vehicle.id, "panico") in pending,
                sabotaje=(vehicle.id, "sabotaje") in pending and (eff_bat_ext is None or eff_bat_ext < 7),
                bateria_ext=eff_bat_ext,
                bateria_int=live_mem.get("bateria_int"),
                bateria_porcentaje=live_mem.get("bateria_porcentaje"),
                online=online,
            )
        result.append(data)
    return result


@router.get("/", response_model=List[schemas.VehiculoOut])
def list_vehiculos(
    search: Optional[str] = Query(None),
    estado: Optional[str] = Query(None),
    empresa_id: Optional[int] = Query(None),
    db: Session = Depends(get_db),
    current_user: models.Usuario = Depends(get_current_user),
    archivados: bool = False,
):
    query = db.query(models.Vehiculo)
    if archivados:
        if current_user.rol not in ("superadmin", "distribuidor"):
            raise HTTPException(403, "Solo el administrador principal o distribuidor puede ver las bajas individuales.")
        query = query.filter(models.Vehiculo.activo.is_(False))
    else:
        query = query.filter(models.Vehiculo.activo.is_(True))
    allowed_ids = get_allowed_empresa_ids(db, current_user)
    if allowed_ids is None:
        if empresa_id:
            query = query.filter(models.Vehiculo.empresa_id == empresa_id)
    else:
        if not allowed_ids:
            return []
        if empresa_id:
            if empresa_id not in allowed_ids:
                return []
            query = query.filter(models.Vehiculo.empresa_id == empresa_id)
        else:
            query = query.filter(models.Vehiculo.empresa_id.in_(allowed_ids))
    allowed_vids = get_allowed_vehiculo_ids(db, current_user)
    if allowed_vids is not None:
        if not allowed_vids:
            return []
        query = query.filter(models.Vehiculo.id.in_(list(allowed_vids)))
    if estado:
        query = query.filter(models.Vehiculo.estado == estado)
    if search:
        query = query.filter(models.Vehiculo.placa.contains(search))
    if archivados:
        # Filtrar en Python las bajas legadas de empresa ("-B<id>") para evitar conflictos de collation LIKE en MySQL 8
        archived_rows = query.options(joinedload(models.Vehiculo.empresa)).order_by(models.Vehiculo.created_at.desc()).all()
        valid_ids = [
            v.id for v in archived_rows
            if v.baja_individual_at is not None
            or (bool(v.empresa and v.empresa.activo) and not (v.placa or "").endswith(f"-B{v.id}"))
        ]
        if not valid_ids:
            return []
        query = db.query(models.Vehiculo).filter(models.Vehiculo.id.in_(valid_ids))
    return _vehiculos_con_telemetria(query.order_by(models.Vehiculo.created_at.desc()), db, current_user.id)


@router.get("/{vehiculo_id}", response_model=schemas.VehiculoOut)
def get_vehiculo(
    vehiculo_id: int,
    db: Session = Depends(get_db),
    current_user: models.Usuario = Depends(get_current_user)
):
    query = db.query(models.Vehiculo).filter(models.Vehiculo.id == vehiculo_id)
    allowed_ids = get_allowed_empresa_ids(db, current_user)
    if allowed_ids is not None:
        if not allowed_ids:
            raise HTTPException(404, "Vehículo no encontrado")
        query = query.filter(models.Vehiculo.empresa_id.in_(allowed_ids))
    allowed_vids = get_allowed_vehiculo_ids(db, current_user)
    if allowed_vids is not None:
        if int(vehiculo_id) not in allowed_vids:
            raise HTTPException(403, "No tienes permisos sobre este vehículo")
    rows = _vehiculos_con_telemetria(query, db, current_user.id)
    if not rows:
        raise HTTPException(404, "Vehículo no encontrado")
    return rows[0]


@router.post("/", response_model=schemas.VehiculoOut, status_code=201)
def create_vehiculo(
    payload: schemas.VehiculoCreate,
    db: Session = Depends(get_db),
    current_user: models.Usuario = Depends(get_current_user)
):
    if current_user.rol not in ('superadmin', 'distribuidor'):
        raise HTTPException(status_code=403, detail="Acción permitida exclusivamente para el Administrador Principal o Distribuidor")

    exists = db.query(models.Vehiculo).filter(models.Vehiculo.placa == payload.placa).first()
    if exists:
        raise HTTPException(status_code=400, detail="Ya existe un vehículo con esa placa")

    if current_user.rol == 'distribuidor':
        if not payload.empresa_id or not can_manage_empresa(db, current_user, payload.empresa_id):
            raise HTTPException(status_code=403, detail="Debes seleccionar una empresa o cliente particular perteneciente a tu cuenta de distribuidor")
        target_empresa_id = payload.empresa_id
    else:
        target_empresa_id = payload.empresa_id or current_user.empresa_id
        if not target_empresa_id:
            empresa_default = db.query(models.Empresa).first()
            target_empresa_id = empresa_default.id if empresa_default else 1

    vehiculo_data = payload.model_dump()
    vehiculo_data["empresa_id"] = target_empresa_id

    vehiculo = models.Vehiculo(**vehiculo_data)
    db.add(vehiculo)
    db.commit()
    db.refresh(vehiculo)

    # Reload with relations
    v = db.query(models.Vehiculo).options(
        joinedload(models.Vehiculo.empresa),
        joinedload(models.Vehiculo.dispositivo),
        joinedload(models.Vehiculo.conductor)
    ).filter(models.Vehiculo.id == vehiculo.id).first()

    data = schemas.VehiculoOut.model_validate(v)
    if v.empresa:
        data.empresa_nombre = v.empresa.nombre
        data.empresa_limite_velocidad = v.empresa.limite_velocidad or 90
    manager.notify_sync(v.empresa_id, {"type": "entity_updated", "entity": "vehiculos", "vehiculo_id": v.id})
    return data


@router.put("/{vehiculo_id}", response_model=schemas.VehiculoOut)
def update_vehiculo(
    vehiculo_id: int,
    payload: schemas.VehiculoUpdate,
    db: Session = Depends(get_db),
    current_user: models.Usuario = Depends(get_current_user)
):
    if current_user.rol not in ['superadmin', 'distribuidor', 'admin']:
        raise HTTPException(status_code=403, detail="Acción permitida exclusivamente para Administradores, Distribuidores y Superadmin")

    query = db.query(models.Vehiculo).filter(models.Vehiculo.id == vehiculo_id)
    allowed_ids = get_allowed_empresa_ids(db, current_user)
    if allowed_ids is not None:
        if not allowed_ids:
            raise HTTPException(status_code=404, detail="Vehículo no encontrado")
        query = query.filter(models.Vehiculo.empresa_id.in_(allowed_ids))

    v = query.filter(models.Vehiculo.activo.is_(True)).with_for_update().first()
    if not v:
        raise HTTPException(status_code=404, detail="Vehículo no encontrado")

    update_data = payload.model_dump(exclude_unset=True)
    if current_user.rol not in ('superadmin', 'distribuidor'):
        update_data.pop("empresa_id", None)
    old_owner = v.empresa_id
    if "empresa_id" in update_data and update_data["empresa_id"] != old_owner:
        if not can_manage_empresa(db, current_user, update_data["empresa_id"]):
            raise HTTPException(403, "No tienes permisos sobre la empresa destino seleccionada.")
        if v.dispositivo_id or db.query(models.LecturaGPS.id).filter_by(vehiculo_id=v.id).first() \
                or db.query(models.AlertaPanico.id).filter_by(vehiculo_id=v.id).first():
            raise HTTPException(409, "Para cambiar de empresa, crea una ficha en el destino y traslada el GPS. El historial pertenece a la empresa original.")
        target = db.query(models.Empresa.id).filter_by(id=update_data["empresa_id"], activo=True).first()
        if not target:
            raise HTTPException(400, "Selecciona una empresa activa.")
        v.conductor_id = None

    if "placa" in update_data:
        exists = db.query(models.Vehiculo).filter(
            models.Vehiculo.placa == update_data["placa"],
            models.Vehiculo.id != vehiculo_id
        ).first()
        if exists:
            raise HTTPException(status_code=400, detail="Ya existe un vehículo con esa placa")

    for key, value in update_data.items():
        setattr(v, key, value)

    db.commit()
    db.refresh(v)

    v_reloaded = db.query(models.Vehiculo).options(
        joinedload(models.Vehiculo.empresa),
        joinedload(models.Vehiculo.dispositivo),
        joinedload(models.Vehiculo.conductor)
    ).filter(models.Vehiculo.id == v.id).first()

    data = schemas.VehiculoOut.model_validate(v_reloaded)
    if v_reloaded.empresa:
        data.empresa_nombre = v_reloaded.empresa.nombre
        data.empresa_limite_velocidad = v_reloaded.empresa.limite_velocidad or 90
    notify_vehicle_change(v_reloaded.empresa_id, v_reloaded.id)
    if old_owner != v_reloaded.empresa_id:
        notify_vehicle_change(old_owner, v_reloaded.id)
    return data


@router.put("/{vehiculo_id}/vincular", response_model=schemas.VehiculoOut)
def vincular_vehiculo(
    vehiculo_id: int,
    payload: schemas.VehiculoVincular,
    db: Session = Depends(get_db),
    current_user: models.Usuario = Depends(get_current_user)
):
    if current_user.rol not in ('superadmin', 'distribuidor'):
        raise HTTPException(status_code=403, detail="Acción permitida exclusivamente para el Administrador Principal o Distribuidor")

    query = db.query(models.Vehiculo).filter(models.Vehiculo.id == vehiculo_id)
    allowed_ids = get_allowed_empresa_ids(db, current_user)
    if allowed_ids is not None:
        if not allowed_ids:
            raise HTTPException(status_code=404, detail="Vehículo no encontrado")
        query = query.filter(models.Vehiculo.empresa_id.in_(allowed_ids))

    v = query.filter(models.Vehiculo.activo.is_(True)).with_for_update().first()
    if not v:
        raise HTTPException(status_code=404, detail="Vehículo no encontrado")

    inventory_owners = None
    if payload.dispositivo_id is not None:
        enforce_dist = current_user.distribuidor_id if current_user.rol == 'distribuidor' else None
        inventory_owners = set_vehicle_device(db, v, payload.dispositivo_id, enforce_distribuidor_id=enforce_dist)

    if payload.conductor_id is not None:
        cond_query = db.query(models.Conductor).filter(
            models.Conductor.id == payload.conductor_id,
            models.Conductor.empresa_id == v.empresa_id,
            models.Conductor.activo.is_(True),
        )
        cond = cond_query.first()
        if not cond:
            raise HTTPException(status_code=404, detail="Conductor no encontrado")

        # Check if conductor is already assigned to another vehicle
        existing = db.query(models.Vehiculo).filter(
            models.Vehiculo.conductor_id == payload.conductor_id,
            models.Vehiculo.id != vehiculo_id,
            models.Vehiculo.empresa_id == v.empresa_id
        ).first()
        if existing:
            raise HTTPException(status_code=400, detail=f"El conductor ya está asignado al vehículo {existing.placa}")

        v.conductor_id = payload.conductor_id

    db.commit()
    db.refresh(v)
    
    v_reloaded = db.query(models.Vehiculo).options(
        joinedload(models.Vehiculo.empresa),
        joinedload(models.Vehiculo.dispositivo),
        joinedload(models.Vehiculo.conductor)
    ).filter(models.Vehiculo.id == v.id).first()

    data = schemas.VehiculoOut.model_validate(v_reloaded)
    if v_reloaded.empresa:
        data.empresa_nombre = v_reloaded.empresa.nombre
        data.empresa_limite_velocidad = v_reloaded.empresa.limite_velocidad or 90
    notify_vehicle_change(v_reloaded.empresa_id, v_reloaded.id, inventory_owners)
    return data


@router.put("/{vehiculo_id}/desvincular-dispositivo", response_model=schemas.VehiculoOut)
def desvincular_dispositivo(
    vehiculo_id: int,
    db: Session = Depends(get_db),
    current_user: models.Usuario = Depends(get_current_user)
):
    if current_user.rol not in ('superadmin', 'distribuidor'):
        raise HTTPException(status_code=403, detail="Acción permitida exclusivamente para el Administrador Principal o Distribuidor")

    query = db.query(models.Vehiculo).filter(models.Vehiculo.id == vehiculo_id)
    allowed_ids = get_allowed_empresa_ids(db, current_user)
    if allowed_ids is not None:
        if not allowed_ids:
            raise HTTPException(status_code=404, detail="Vehículo no encontrado")
        query = query.filter(models.Vehiculo.empresa_id.in_(allowed_ids))
    v = query.filter(models.Vehiculo.activo.is_(True)).with_for_update().first()
    if not v:
        raise HTTPException(status_code=404, detail="Vehículo no encontrado")

    inventory_owners = set_vehicle_device(db, v, None)

    db.commit()
    db.refresh(v)

    v_reloaded = db.query(models.Vehiculo).options(
        joinedload(models.Vehiculo.empresa),
        joinedload(models.Vehiculo.dispositivo),
        joinedload(models.Vehiculo.conductor)
    ).filter(models.Vehiculo.id == v.id).first()

    data = schemas.VehiculoOut.model_validate(v_reloaded)
    if v_reloaded.empresa:
        data.empresa_nombre = v_reloaded.empresa.nombre
        data.empresa_limite_velocidad = v_reloaded.empresa.limite_velocidad or 90
    notify_vehicle_change(v_reloaded.empresa_id, v_reloaded.id, inventory_owners)
    return data


@router.put("/{vehiculo_id}/desvincular-conductor", response_model=schemas.VehiculoOut)
def desvincular_conductor(
    vehiculo_id: int,
    db: Session = Depends(get_db),
    current_user: models.Usuario = Depends(get_current_user)
):
    if current_user.rol not in ('superadmin', 'distribuidor'):
        raise HTTPException(status_code=403, detail="Acción permitida exclusivamente para el Administrador Principal o Distribuidor")

    query = db.query(models.Vehiculo).filter(models.Vehiculo.id == vehiculo_id)
    allowed_ids = get_allowed_empresa_ids(db, current_user)
    if allowed_ids is not None:
        if not allowed_ids:
            raise HTTPException(status_code=404, detail="Vehículo no encontrado")
        query = query.filter(models.Vehiculo.empresa_id.in_(allowed_ids))
    v = query.first()
    if not v:
        raise HTTPException(status_code=404, detail="Vehículo no encontrado")

    v.conductor_id = None
    db.commit()
    db.refresh(v)

    v_reloaded = db.query(models.Vehiculo).options(
        joinedload(models.Vehiculo.empresa),
        joinedload(models.Vehiculo.dispositivo),
        joinedload(models.Vehiculo.conductor)
    ).filter(models.Vehiculo.id == v.id).first()

    data = schemas.VehiculoOut.model_validate(v_reloaded)
    if v_reloaded.empresa:
        data.empresa_nombre = v_reloaded.empresa.nombre
        data.empresa_limite_velocidad = v_reloaded.empresa.limite_velocidad or 90
    manager.notify_sync(v_reloaded.empresa_id, {"type": "entity_updated", "entity": "vehiculos", "vehiculo_id": v_reloaded.id})
    return data


@router.delete("/{vehiculo_id}")
def delete_vehiculo(
    vehiculo_id: int,
    db: Session = Depends(get_db),
    current_user: models.Usuario = Depends(get_current_user)
):
    if current_user.rol not in ("superadmin", "distribuidor"):
        raise HTTPException(403, "Solo el administrador principal o distribuidor puede dar de baja vehículos.")
    v = db.query(models.Vehiculo).filter_by(id=vehiculo_id).with_for_update().first()
    if not v or not can_manage_empresa(db, current_user, v.empresa_id) or (not v.activo and not _individual_archive(v)):
        raise HTTPException(404, "Vehículo no encontrado")
    if v.dispositivo_id is not None:
        raise HTTPException(409, "Desvincule el GPS antes de dar de baja el vehículo.")
    if v.activo:
        v.activo = False
        v.baja_individual_at = datetime.utcnow()
        v.conductor_id = None
        db.commit()
        notify_vehicle_change(v.empresa_id, v.id)
    return {"status": "ok", "message": "Vehículo dado de baja"}


def _individual_archive(vehicle: models.Vehiculo):
    return vehicle.baja_individual_at is not None or (
        bool(vehicle.empresa and vehicle.empresa.activo) and not vehicle.placa.endswith(f"-B{vehicle.id}")
    )


@router.post("/{vehiculo_id}/reactivar")
def restore_vehiculo(
    vehiculo_id: int,
    db: Session = Depends(get_db),
    current_user: models.Usuario = Depends(get_current_user)
):
    if current_user.rol not in ("superadmin", "distribuidor"):
        raise HTTPException(403, "Solo el administrador principal o distribuidor puede reactivar vehículos.")
    v = db.query(models.Vehiculo).filter_by(id=vehiculo_id).with_for_update().first()
    if not v or not can_manage_empresa(db, current_user, v.empresa_id) or (not v.activo and not _individual_archive(v)):
        raise HTTPException(404, "Baja individual no encontrada")
    if not v.empresa or not v.empresa.activo:
        raise HTTPException(409, "Reactive primero la cuenta propietaria del vehículo.")
    if not v.activo:
        v.activo = True
        v.baja_individual_at = None
        db.commit()
        notify_vehicle_change(v.empresa_id, v.id)
    return {"status": "ok", "message": "Vehículo reactivado"}


import math

def haversine(lat1, lon1, lat2, lon2):
    R = 6371.0 # Radius of earth in kilometers
    dLat = math.radians(lat2 - lat1)
    dLon = math.radians(lon2 - lon1)
    lat1 = math.radians(lat1)
    lat2 = math.radians(lat2)
    a = math.sin(dLat/2)**2 + math.cos(lat1)*math.cos(lat2)*math.sin(dLon/2)**2
    c = 2 * math.asin(math.sqrt(a))
    return R * c


def sanitize_route_points(lecturas):
    """
    Filtro conservador anti-telaraña (GPS drift en estacionamiento / cocheras techadas)
    para Historial de Rutas y Reportes:
      Paso 1: Neutraliza ráfagas fantasma de velocidad Doppler bajo techo con motor APAGADO
              (ignición=False, 0 < vel <= 15 km/h, rodeadas de vel==0) que no desplazan más de 120m
              ni duran más de 180s (un remolque real supera 120m o 15 km/h y se conserva íntegro).
      Paso 2:
        - Si el vehículo está detenido (vel == 0 antes, ahora y después) y la coordenada rebota
          dentro del cono multipath (<= 600m o salto en <= 180s), ancla la posición de parqueo.
        - Si ocurre un salto físicamente imposible (> 220 km/h implícitos cuando vel < 120 km/h),
          descarta el salto para no trazar líneas rectas atravesando manzanas.
    En viajes reales en circulación (ignición ON / velocidad > 0 sostenida) conserva cada punto 100% fiel.
    """
    n = len(lecturas)
    if n == 0:
        return []

    raw_lats = [float(l.latitud) for l in lecturas]
    raw_lngs = [float(l.longitud) for l in lecturas]
    vels = [int(l.velocidad or 0) for l in lecturas]
    igns = [bool(l.ignicion) for l in lecturas]
    tss = [l.timestamp for l in lecturas]

    # Paso 1: Detectar y neutralizar micro-ráfagas Doppler fantasma con motor apagado (<= 120m de radio)
    idx = 0
    while idx < n:
        if not igns[idx] and 0 < vels[idx] <= 15:
            start = idx
            while idx < n and (not igns[idx]) and 0 < vels[idx] <= 15:
                idx += 1
            end = idx - 1
            has_prev_stop = (start > 0 and vels[start - 1] == 0)
            has_next_stop = (end == n - 1 or vels[end + 1] == 0)
            if has_prev_stop and has_next_stop:
                ref_lat, ref_lng = raw_lats[start - 1], raw_lngs[start - 1]
                dur_s = (tss[end] - tss[start - 1]).total_seconds()
                max_span_m = max(
                    haversine(ref_lat, ref_lng, raw_lats[k], raw_lngs[k]) * 1000.0
                    for k in range(start, end + 1)
                )
                end_span_m = (
                    haversine(ref_lat, ref_lng, raw_lats[end + 1], raw_lngs[end + 1]) * 1000.0
                    if end + 1 < n
                    else 0.0
                )
                if 0 <= dur_s <= 180.0 and max_span_m <= 120.0 and end_span_m <= 120.0:
                    for k in range(start, end + 1):
                        vels[k] = 0
        else:
            idx += 1

    # Paso 2: Anclaje estacionario anti-rebote y descarte de saltos telepáticos imposibles
    cleaned = []
    anchor_lat = None
    anchor_lng = None
    anchor_ts = None
    anchor_vel = 0

    for i, lec in enumerate(lecturas):
        lat = raw_lats[i]
        lng = raw_lngs[i]
        vel = vels[i]
        ign = igns[i]
        ts = tss[i]

        if anchor_lat is not None and anchor_lng is not None and anchor_ts is not None:
            dist_km = haversine(anchor_lat, anchor_lng, lat, lng)
            dt_sec = (ts - anchor_ts).total_seconds()
            next_vel = vels[i + 1] if i + 1 < n else 0

            # Regla A: Rebote estacionario (0 km/h consecutivo dentro del cono multipath <= 600m o salto rápido)
            if vel == 0 and anchor_vel == 0 and next_vel == 0:
                if dist_km <= 0.6 or (0 <= dt_sec <= 180 and dist_km > 0.05):
                    lat, lng = anchor_lat, anchor_lng
            # Regla B: Salto telepático imposible (> 220 km/h implícitos sin velocidad reportada acorde)
            elif dt_sec > 0 and dist_km > 0.05:
                implied_kmh = dist_km / (dt_sec / 3600.0)
                if implied_kmh > 220.0 and vel < 120:
                    lat, lng = anchor_lat, anchor_lng

        anchor_lat = lat
        anchor_lng = lng
        anchor_ts = ts
        anchor_vel = vel

        cleaned.append({
            "latitud": lat,
            "longitud": lng,
            "velocidad": vel,
            "ignicion": ign,
            "bateria_ext": lec.bateria_ext,
            "bateria_int": lec.bateria_int,
            "bateria_porcentaje": lec.bateria_porcentaje,
            "timestamp": ts,
        })

    return cleaned

@router.put("/{vehiculo_id}/resguardo")
def toggle_modo_resguardo(
    vehiculo_id: int,
    payload: schemas.VehiculoResguardoToggle,
    db: Session = Depends(get_db),
    current_user: models.Usuario = Depends(get_current_user),
):
    """
    Activa o desactiva el Modo Resguardo EXCLUSIVAMENTE para el usuario autenticado actual.
    Cada usuario (cliente, familiar, operador o superadmin) controla su propio escudo
    de forma 100% independiente sin afectar jamás a ningún otro usuario.
    """
    vehiculo = db.query(models.Vehiculo).filter(models.Vehiculo.id == vehiculo_id, models.Vehiculo.activo == True).first()
    if not vehiculo:
        raise HTTPException(status_code=404, detail="Vehículo no encontrado")
    if not can_access_vehiculo(db, current_user, vehiculo):
        raise HTTPException(status_code=403, detail="No tienes permisos sobre este vehículo")

    now_utc = datetime.utcnow()
    entry = db.query(models.UsuarioResguardo).filter(
        models.UsuarioResguardo.usuario_id == current_user.id,
        models.UsuarioResguardo.vehiculo_id == vehiculo.id,
    ).first()

    if payload.activo:
        from app.services.tcp_listener import LATEST_LIVE_TELEMETRY
        lat = None
        lng = None
        current_ign = False
        current_speed = 0
        is_online_now = False
        if vehiculo.dispositivo_id:
            live_mem = LATEST_LIVE_TELEMETRY.get((vehiculo.id, vehiculo.dispositivo_id)) or {}
            c_lat = live_mem.get("latitud")
            c_lng = live_mem.get("longitud")
            live_ts = live_mem.get("received_at") or live_mem.get("timestamp_dt")
            if live_ts and abs((now_utc - live_ts).total_seconds()) <= 900:
                is_online_now = True
                current_ign = bool(live_mem.get("ignicion"))
                current_speed = int(live_mem.get("velocidad") or 0)
            if c_lat is not None and c_lng is not None and (c_lat != 0 or c_lng != 0):
                lat, lng = float(c_lat), float(c_lng)
        if lat is None or lng is None or not is_online_now:
            last_lec = (
                db.query(
                    models.LecturaGPS.latitud,
                    models.LecturaGPS.longitud,
                    models.LecturaGPS.ignicion,
                    models.LecturaGPS.velocidad,
                    models.LecturaGPS.timestamp,
                )
                .filter(
                    models.LecturaGPS.vehiculo_id == vehiculo.id,
                    (models.LecturaGPS.latitud != 0) | (models.LecturaGPS.longitud != 0),
                )
                .order_by(models.LecturaGPS.timestamp.desc())
                .first()
            )
            if last_lec:
                if lat is None or lng is None:
                    lat, lng = float(last_lec[0]), float(last_lec[1])
                if not is_online_now and last_lec[4] and abs((now_utc - last_lec[4]).total_seconds()) <= 900:
                    is_online_now = True
                    current_ign = bool(last_lec[2])
                    current_speed = int(last_lec[3] or 0)

        # Modo Resguardo (Parqueo Seguro) solo se activa con vehículo estacionado y motor apagado
        # (o bloqueado remotamente y detenido). Evita falsas alarmas al activar en marcha.
        is_motor_blocked = bool(vehiculo.motor_cortado)
        if is_online_now and (current_speed > 2 or (current_ign and not is_motor_blocked)):
            raise HTTPException(
                status_code=400,
                detail="Estaciona y apaga el motor para activar el Modo Resguardo (Parqueo Seguro).",
            )

        if not entry:
            entry = models.UsuarioResguardo(
                usuario_id=current_user.id,
                vehiculo_id=vehiculo.id,
            )
            db.add(entry)
        entry.activo = True
        entry.lat = lat
        entry.lng = lng
        entry.radio_m = payload.radio_m or 20
        entry.ignicion_al_activar = current_ign
        entry.activado_at = now_utc
        entry.encendido_pendiente_at = None
    else:
        if entry:
            db.refresh(entry)
            entry.activo = False
            entry.activado_at = None
            entry.encendido_pendiente_at = None

    db.commit()
    if entry:
        db.refresh(entry)

    try:
        from app.services.tcp_listener import RESGUARDO_IGNITION_NOTIFIED_AT
        RESGUARDO_IGNITION_NOTIFIED_AT.pop((current_user.id, vehiculo.id), None)
    except Exception:
        pass

    is_active = bool(entry and entry.activo)
    payload_out = {
        "type": "resguardo_updated",
        "entity": "vehiculos",
        "vehiculo_id": vehiculo.id,
        "placa": vehiculo.placa,
        "modo_resguardo": is_active,
        "resguardo_lat": entry.lat if is_active else None,
        "resguardo_lng": entry.lng if is_active else None,
        "resguardo_radio_m": (entry.radio_m or 20) if entry else 20,
        "resguardo_activado_at": (
            entry.activado_at.isoformat() + "Z"
            if (is_active and entry.activado_at)
            else None
        ),
    }

    # Sincronizar ÚNICAMENTE las sesiones abiertas de ESTE usuario (nunca activa el escudo en otros usuarios)
    if current_user.id is not None:
        manager.notify_user_sync(current_user.id, payload_out)

    # Si un Propietario de Unidad dentro de una empresa activa su Escudo individual,
    # enviamos un aviso informativo ligero al Gerente y Operadores de esa empresa (jamás a otros propietarios
    # y jamás activando el escudo en sus pantallas).
    if current_user.rol == "propietario" and is_active and vehiculo.empresa_id is not None:
        emp_nombre = vehiculo.empresa.nombre if vehiculo.empresa else "Empresa"
        notice_title = f"🛡️ Escudo activado por propietario ({vehiculo.placa})"
        notice_body = f"El propietario {current_user.nombre} activó su Modo Resguardo en {vehiculo.placa} ({emp_nombre})."
        manager.notify_roles_sync(
            vehiculo.empresa_id,
            {"admin", "operador"},
            {
                "type": "owner_activity_notice",
                "subtype": "resguardo_on",
                "vehiculo_id": vehiculo.id,
                "placa": vehiculo.placa,
                "usuario_nombre": current_user.nombre,
                "title": notice_title,
                "message": notice_body,
            },
            include_superadmin=False,
        )
        try:
            import threading
            from app.services.push_service import send_web_push_sync
            threading.Thread(
                target=send_web_push_sync,
                kwargs={
                    "empresa_id": vehiculo.empresa_id,
                    "title": notice_title,
                    "body": notice_body,
                    "url": f"/monitoreo?vehiculo={vehiculo.id}",
                    "tag": f"copai-owner-shield-{vehiculo.id}",
                    "allowed_roles": {"admin", "operador"},
                    "include_superadmins": False,
                },
                daemon=True,
            ).start()
        except Exception:
            pass

    return {"status": "ok", **payload_out}


@router.post("/{vehiculo_id}/resguardo/no-fui-yo")
def confirmar_encendido_no_autorizado(
    vehiculo_id: int,
    db: Session = Depends(get_db),
    current_user: models.Usuario = Depends(get_current_user),
):
    """
    Cuando el usuario pulsa '🚨 No fui yo' en el aviso de encendido de Modo Resguardo:
    crea una alerta privada pendiente ('encendido_no_autorizado') exclusivamente para este usuario,
    marcando el vehículo en ROJO en su mapa con barra de seguimiento activa hasta que marque 'Solucionado'.
    """
    vehiculo = db.query(models.Vehiculo).options(
        joinedload(models.Vehiculo.conductor)
    ).filter(models.Vehiculo.id == vehiculo_id, models.Vehiculo.activo == True).first()
    if not vehiculo:
        raise HTTPException(status_code=404, detail="Vehículo no encontrado")
    if not can_access_vehiculo(db, current_user, vehiculo):
        raise HTTPException(status_code=403, detail="No tienes permisos sobre este vehículo")

    from app.services.tcp_listener import LATEST_LIVE_TELEMETRY
    lat, lng = 0.0, 0.0
    if vehiculo.dispositivo_id:
        live_mem = LATEST_LIVE_TELEMETRY.get((vehiculo.id, vehiculo.dispositivo_id)) or {}
        c_lat, c_lng = live_mem.get("latitud"), live_mem.get("longitud")
        if c_lat is not None and c_lng is not None and (c_lat != 0 or c_lng != 0):
            lat, lng = float(c_lat), float(c_lng)
    if lat == 0.0 and lng == 0.0:
        last_lec = (
            db.query(models.LecturaGPS.latitud, models.LecturaGPS.longitud)
            .filter(
                models.LecturaGPS.vehiculo_id == vehiculo.id,
                (models.LecturaGPS.latitud != 0) | (models.LecturaGPS.longitud != 0),
            )
            .order_by(models.LecturaGPS.timestamp.desc())
            .first()
        )
        if last_lec:
            lat, lng = float(last_lec[0]), float(last_lec[1])

    now_utc = datetime.utcnow()
    existing = db.query(models.AlertaPanico).filter(
        models.AlertaPanico.vehiculo_id == vehiculo.id,
        models.AlertaPanico.usuario_objetivo_id == current_user.id,
        models.AlertaPanico.tipo == "encendido_no_autorizado",
        models.AlertaPanico.estado == "pendiente",
    ).order_by(models.AlertaPanico.fecha_hora.desc()).first()

    if existing:
        existing.latitud = lat
        existing.longitud = lng
        existing.fecha_hora = now_utc
        alerta = existing
    else:
        alerta = models.AlertaPanico(
            vehiculo_id=vehiculo.id,
            usuario_objetivo_id=current_user.id,
            latitud=lat,
            longitud=lng,
            estado="pendiente",
            tipo="encendido_no_autorizado",
            fecha_hora=now_utc,
            observaciones_atencion="Encendido no autorizado confirmado por el usuario (No fui yo) en Modo Resguardo.",
        )
        db.add(alerta)
    ur_entry = db.query(models.UsuarioResguardo).filter(
        models.UsuarioResguardo.usuario_id == current_user.id,
        models.UsuarioResguardo.vehiculo_id == vehiculo.id,
    ).first()
    if ur_entry:
        db.refresh(ur_entry)
        ur_entry.encendido_pendiente_at = None
    db.commit()
    db.refresh(alerta)

    out = {
        "id": alerta.id,
        "vehiculo_id": vehiculo.id,
        "placa": vehiculo.placa,
        "conductor_nombre": vehiculo.conductor.nombre if vehiculo.conductor else "Titular / Unidad",
        "latitud": alerta.latitud,
        "longitud": alerta.longitud,
        "estado": alerta.estado,
        "tipo": alerta.tipo,
        "fecha_hora": alerta.fecha_hora.isoformat() + "Z",
    }
    manager.notify_user_sync(
        current_user.id,
        {
            "type": "resguardo_ignition_resolved",
            "vehiculo_id": vehiculo.id,
            "alerta": out,
        },
    )
    return out


@router.post("/{vehiculo_id}/motor-control")
def controlar_motor_remoto(
    vehiculo_id: int,
    payload: schemas.MotorControlRequest,
    db: Session = Depends(get_db),
    current_user: models.Usuario = Depends(get_current_user),
):
    """
    Apaga (corta combustible/encendido vía DOUT1: `setdigout 1`) o restaura (`setdigout 0`) el motor
    de un vehículo Teltonika (FMC920 pin blanco / FMC130 DOUT1) por Codec 12 sobre GPRS/TCP.
    Medidas de seguridad obligatorias:
      1. Contraseña del usuario autenticado obligatoria.
      2. Solo habilitado si el GPS tiene activado `tiene_corte_motor = True` (relé instalado).
      3. Protección vial: bloquea el apagado si el vehículo circula a más de 20 km/h.
      4. Auditoría completa en `comandos_gps` + cola automática si el GPS reconecta segundos después.
    """
    from app.core.security import verify_password
    from app.services.tcp_listener import LATEST_LIVE_TELEMETRY, send_codec12_command_sync

    if not verify_password(payload.password, current_user.password_hash):
        raise HTTPException(status_code=403, detail="Contraseña incorrecta. Verifica tu clave para autorizar el comando.")

    vehiculo = (
        db.query(models.Vehiculo)
        .options(joinedload(models.Vehiculo.dispositivo), joinedload(models.Vehiculo.empresa))
        .filter(models.Vehiculo.id == vehiculo_id, models.Vehiculo.activo == True)
        .first()
    )
    if not vehiculo:
        raise HTTPException(status_code=404, detail="Vehículo no encontrado")
    if not can_access_vehiculo(db, current_user, vehiculo):
        raise HTTPException(status_code=403, detail="No tienes permisos sobre este vehículo")
    if not vehiculo.dispositivo or not vehiculo.dispositivo.activo:
        raise HTTPException(status_code=400, detail="Este vehículo no tiene un dispositivo GPS activo vinculado.")
    if not vehiculo.dispositivo.tiene_corte_motor:
        raise HTTPException(
            status_code=400,
            detail="Este GPS no tiene habilitado el relé de corte de motor (DOUT1). Actívalo en Dispositivos GPS cuando instales el relé.",
        )

    # Verificar velocidad actual en vivo para protección vial (> 20 km/h bloquea el corte de motor)
    now_utc = datetime.utcnow()
    current_speed = 0
    live_mem = LATEST_LIVE_TELEMETRY.get((vehiculo.id, vehiculo.dispositivo_id)) or {}
    if live_mem.get("timestamp_dt") and abs((now_utc - live_mem["timestamp_dt"]).total_seconds()) <= 900:
        current_speed = int(live_mem.get("velocidad") or 0)
    else:
        last_lec = (
            db.query(models.LecturaGPS.velocidad, models.LecturaGPS.timestamp)
            .filter(models.LecturaGPS.vehiculo_id == vehiculo.id)
            .order_by(models.LecturaGPS.timestamp.desc())
            .first()
        )
        if last_lec and last_lec[1] and abs((now_utc - last_lec[1]).total_seconds()) <= 900:
            current_speed = int(last_lec[0] or 0)

    is_cut = payload.accion == "apagar"
    if is_cut and current_speed > 20:
        raise HTTPException(
            status_code=409,
            detail=f"Bloqueo de seguridad vial: el vehículo circula a {current_speed} km/h. Por seguridad solo se permite apagar el motor a 20 km/h o menos.",
        )

    comando_str = "setdigout 1" if is_cut else "setdigout 0"
    accion_db = "apagar_motor" if is_cut else "encender_motor"

    # Reemplazar comandos de motor pendientes anteriores del mismo GPS para evitar ejecutar órdenes obsoletas al reconectar
    db.query(models.ComandoGPS).filter(
        models.ComandoGPS.dispositivo_id == vehiculo.dispositivo_id,
        models.ComandoGPS.estado == "pendiente",
        models.ComandoGPS.accion.in_(["apagar_motor", "encender_motor"]),
    ).update({"estado": "reemplazado"}, synchronize_session=False)

    cmd_row = models.ComandoGPS(
        vehiculo_id=vehiculo.id,
        dispositivo_id=vehiculo.dispositivo_id,
        usuario_id=current_user.id,
        accion=accion_db,
        comando=comando_str,
        estado="pendiente",
        velocidad_al_solicitar=current_speed,
        created_at=now_utc,
    )
    db.add(cmd_row)
    db.flush()

    # Intentar despacho inmediato por socket TCP Codec 12 activo (0 gasto de SMS)
    delivery_status, gps_response = send_codec12_command_sync(vehiculo.dispositivo.imei, comando_str, timeout=4.0)
    cmd_row.estado = delivery_status
    if gps_response:
        cmd_row.respuesta_gps = gps_response[:250]
    if delivery_status in {"confirmado", "enviado"}:
        cmd_row.executed_at = datetime.utcnow()
        vehiculo.motor_cortado = is_cut
    else:
        # En cola: marcar intención pendiente y se ejecutará apenas el GPS reconecte al puerto 5000
        vehiculo.motor_cortado = is_cut

    # Si el usuario desbloquea su propio motor con contraseña y tenía su Modo Resguardo activo en esta unidad,
    # desactivar automáticamente SU propio escudo para evitar un falso aviso "¿Fuiste tú?" al arrancar con la llave.
    auto_disarmed_shield = False
    if not is_cut:
        my_resg = db.query(models.UsuarioResguardo).filter(
            models.UsuarioResguardo.usuario_id == current_user.id,
            models.UsuarioResguardo.vehiculo_id == vehiculo.id,
            models.UsuarioResguardo.activo == True,
        ).first()
        if my_resg:
            my_resg.activo = False
            my_resg.activado_at = None
            my_resg.encendido_pendiente_at = None
            auto_disarmed_shield = True

    db.commit()
    db.refresh(cmd_row)

    if auto_disarmed_shield:
        try:
            from app.services.tcp_listener import RESGUARDO_IGNITION_NOTIFIED_AT
            RESGUARDO_IGNITION_NOTIFIED_AT.pop((current_user.id, vehiculo.id), None)
        except Exception:
            pass
        manager.notify_user_sync(
            current_user.id,
            {
                "type": "resguardo_updated",
                "entity": "vehiculos",
                "vehiculo_id": vehiculo.id,
                "placa": vehiculo.placa,
                "modo_resguardo": False,
                "resguardo_lat": None,
                "resguardo_lng": None,
                "resguardo_radio_m": 20,
                "resguardo_activado_at": None,
            },
        )

    motor_cut_by = current_user.nombre if vehiculo.motor_cortado else None
    motor_cut_at_dt = (cmd_row.executed_at or cmd_row.created_at) if vehiculo.motor_cortado else None
    motor_cut_at_iso = (motor_cut_at_dt.isoformat() + "Z") if motor_cut_at_dt else None

    manager.notify_sync(
        vehiculo.empresa_id,
        {
            "type": "motor_control_updated",
            "entity": "vehiculos",
            "vehiculo_id": vehiculo.id,
            "placa": vehiculo.placa,
            "motor_cortado": bool(vehiculo.motor_cortado),
            "motor_cortado_por": motor_cut_by,
            "motor_cortado_at": motor_cut_at_iso,
            "comando_estado": cmd_row.estado,
            "respuesta_gps": cmd_row.respuesta_gps,
        },
    )

    # Notificación suave (campanilla, jamás sirena SOS) al ejecutar Apagar/Bloquear o Desbloquear motor:
    # - Si lo hace un Propietario: avisa a Superadmin, Gerente y Operadores de esa empresa (JAMÁS a otros propietarios).
    # - Si lo hace Gerente/Operador/Superadmin/Familiar: avisa a Superadmin, Gerente, Operadores y al/los
    #   Propietario(s) asignados específicamente a ese vehículo (siempre excluyendo a quien ejecutó el comando).
    emp_nombre = vehiculo.empresa.nombre if vehiculo.empresa else "Empresa"
    action_verb = "APAGAR / BLOQUEAR" if is_cut else "DESBLOQUEAR"
    actor_role_tag = "por Propietario" if current_user.rol == "propietario" else f"({current_user.nombre})"
    notice_title = (
        f"🔒 Corte de Motor {actor_role_tag} · {vehiculo.placa}"
        if is_cut
        else f"🔓 Desbloqueo de Motor {actor_role_tag} · {vehiculo.placa}"
    )
    notice_body = (
        f"{current_user.nombre} solicitó {action_verb} el motor de {vehiculo.placa} "
        f"({emp_nombre} · estado: {cmd_row.estado})."
    )
    notice_ws_payload = {
        "type": "owner_activity_notice",
        "subtype": "motor_cut" if is_cut else "motor_restore",
        "vehiculo_id": vehiculo.id,
        "placa": vehiculo.placa,
        "usuario_nombre": current_user.nombre,
        "title": notice_title,
        "message": notice_body,
    }

    if current_user.rol == "propietario":
        manager.notify_roles_sync(
            vehiculo.empresa_id,
            {"admin", "operador"},
            notice_ws_payload,
            include_superadmin=True,
        )
        try:
            import threading
            from app.services.push_service import send_web_push_sync
            threading.Thread(
                target=send_web_push_sync,
                kwargs={
                    "empresa_id": vehiculo.empresa_id,
                    "title": notice_title,
                    "body": notice_body,
                    "url": f"/monitoreo?vehiculo={vehiculo.id}",
                    "tag": f"copai-owner-motor-{vehiculo.id}",
                    "allowed_roles": {"admin", "operador"},
                    "include_superadmins": True,
                    "exclude_user_id": current_user.id,
                },
                daemon=True,
            ).start()
        except Exception:
            pass
    else:
        manager.notify_roles_sync(
            vehiculo.empresa_id,
            {"admin", "operador"},
            notice_ws_payload,
            include_superadmin=True,
            exclude_user_id=current_user.id,
        )
        # Avisar también a los propietarios asignados específicamente a esta unidad (jamás a propietarios de otros carros)
        owner_ids = [
            int(r[0])
            for r in db.query(models.UsuarioVehiculo.usuario_id)
            .filter(models.UsuarioVehiculo.vehiculo_id == vehiculo.id)
            .all()
            if int(r[0]) != int(current_user.id)
        ]
        for owner_uid in owner_ids:
            manager.notify_user_sync(owner_uid, notice_ws_payload)
        try:
            import threading
            from app.services.push_service import send_web_push_sync
            threading.Thread(
                target=send_web_push_sync,
                kwargs={
                    "empresa_id": vehiculo.empresa_id,
                    "title": notice_title,
                    "body": notice_body,
                    "url": f"/monitoreo?vehiculo={vehiculo.id}",
                    "tag": f"copai-motor-{vehiculo.id}",
                    "vehiculo_id": vehiculo.id,
                    "include_superadmins": True,
                    "exclude_user_id": current_user.id,
                },
                daemon=True,
            ).start()
        except Exception:
            pass

    if delivery_status == "confirmado":
        msg = (
            f"Motor apagado y confirmado por el GPS ({gps_response or 'DOUT1=1'})."
            if is_cut
            else f"Motor restaurado y confirmado por el GPS ({gps_response or 'DOUT1=0'})."
        )
    elif delivery_status == "enviado":
        msg = (
            "Comando de apagado enviado al GPS en vivo (DOUT1 activado)."
            if is_cut
            else "Comando de restauración enviado al GPS en vivo (DOUT1 liberado)."
        )
    else:
        msg = (
            "GPS sin conexión TCP en este instante: el comando de apagado quedó en cola y se ejecutará automáticamente apenas reconecte."
            if is_cut
            else "GPS sin conexión TCP en este instante: el comando de restauración quedó en cola y se ejecutará apenas reconecte."
        )
    if auto_disarmed_shield:
        msg = f"{msg} Tu Modo Resguardo también se desactivó automáticamente."

    return {
        "status": "ok",
        "comando_id": cmd_row.id,
        "accion": payload.accion,
        "comando": comando_str,
        "estado": cmd_row.estado,
        "respuesta_gps": cmd_row.respuesta_gps,
        "motor_cortado": bool(vehiculo.motor_cortado),
        "motor_cortado_por": motor_cut_by,
        "motor_cortado_at": motor_cut_at_iso,
        "resguardo_desactivado": auto_disarmed_shield,
        "velocidad_actual": current_speed,
        "message": msg,
    }


@router.get("/{vehiculo_id}/comandos", response_model=List[schemas.ComandoGPSOut])
def listar_comandos_vehiculo(
    vehiculo_id: int,
    db: Session = Depends(get_db),
    current_user: models.Usuario = Depends(get_current_user),
):
    vehiculo = db.query(models.Vehiculo).filter(models.Vehiculo.id == vehiculo_id).first()
    if not vehiculo:
        raise HTTPException(status_code=404, detail="Vehículo no encontrado")
    if not can_access_vehiculo(db, current_user, vehiculo):
        raise HTTPException(status_code=403, detail="No tienes permisos sobre este vehículo")
    rows = (
        db.query(models.ComandoGPS)
        .options(joinedload(models.ComandoGPS.usuario))
        .filter(models.ComandoGPS.vehiculo_id == vehiculo_id)
        .order_by(models.ComandoGPS.created_at.desc())
        .limit(12)
        .all()
    )
    out = []
    for r in rows:
        item = schemas.ComandoGPSOut.model_validate(r)
        if r.usuario:
            item.usuario_nombre = r.usuario.nombre
        out.append(item)
    return out


@router.get("/{vehiculo_id}/historial", response_model=schemas.HistorialResponse)
def get_historial(
    vehiculo_id: int,
    fecha_inicio: str,
    fecha_fin: str,
    db: Session = Depends(get_db),
    current_user: models.Usuario = Depends(get_current_user)
):
    query = db.query(models.Vehiculo).filter(models.Vehiculo.id == vehiculo_id)
    allowed_ids = get_allowed_empresa_ids(db, current_user)
    if allowed_ids is not None:
        if not allowed_ids:
            raise HTTPException(status_code=404, detail="Vehículo no encontrado")
        query = query.filter(models.Vehiculo.empresa_id.in_(allowed_ids))
    vehiculo = query.first()

    if not vehiculo:
        raise HTTPException(status_code=404, detail="Vehículo no encontrado")
    if not can_access_vehiculo(db, current_user, vehiculo):
        raise HTTPException(status_code=403, detail="No tienes permisos sobre este vehículo")

    # Normalizar siempre a UTC naive interpretando entradas sin zona como Hora Perú (UTC-5)
    try:
        inicio = parse_filter_to_naive_utc(fecha_inicio, is_end=False)
        fin = parse_filter_to_naive_utc(fecha_fin, is_end=True)
    except ValueError:
        raise HTTPException(status_code=400, detail="Formato de fecha inválido")

    lecturas = db.query(models.LecturaGPS).filter(
        models.LecturaGPS.vehiculo_id == vehiculo_id,
        models.LecturaGPS.timestamp >= inicio,
        models.LecturaGPS.timestamp <= fin,
        models.LecturaGPS.latitud.between(-90, 90),
        models.LecturaGPS.longitud.between(-180, 180),
        (models.LecturaGPS.latitud != 0) | (models.LecturaGPS.longitud != 0),
    ).order_by(models.LecturaGPS.timestamp).all()

    if not lecturas and bool(vehiculo.placa and vehiculo.placa.startswith('DEMO-')):
        demo_all = db.query(models.LecturaGPS).filter(
            models.LecturaGPS.vehiculo_id == vehiculo_id
        ).order_by(models.LecturaGPS.id.asc()).all()
        if demo_all:
            base_time = inicio.replace(hour=8, minute=0, second=0, microsecond=0)
            lecturas = []
            for idx, d_lec in enumerate(demo_all):
                fake_pt = models.LecturaGPS(
                    vehiculo_id=d_lec.vehiculo_id,
                    latitud=d_lec.latitud,
                    longitud=d_lec.longitud,
                    velocidad=d_lec.velocidad,
                    ignicion=d_lec.ignicion,
                    bateria_ext=d_lec.bateria_ext,
                    bateria_int=d_lec.bateria_int,
                    bateria_porcentaje=d_lec.bateria_porcentaje,
                    timestamp=base_time + timedelta(minutes=idx * 2)
                )
                lecturas.append(fake_pt)

    coordenadas = []
    distancia_total = 0.0
    velocidad_maxima = 0
    tiempo_encendido_minutos = 0.0
    
    paradas = []
    
    # State tracking for stops
    stop_start_time = None
    stop_lat = None
    stop_lon = None

    if not lecturas:
        return {
            "coordenadas": [],
            "estadisticas": {
                "distancia_km": 0.0,
                "velocidad_maxima": 0,
                "velocidad_promedio": 0.0,
                "tiempo_encendido_minutos": 0.0,
                "tiempo_detenido_minutos": 0.0,
                "total_paradas": 0
            },
            "paradas": []
        }

    cleaned_points = sanitize_route_points(lecturas)

    for i, pt in enumerate(cleaned_points):
        coordenadas.append(pt)
        
        velocidad_maxima = max(velocidad_maxima, pt["velocidad"])
            
        if i > 0:
            prev_pt = cleaned_points[i - 1]
            # Calculate distance (libre de saltos fantasma de parqueo bajo techo)
            dist = haversine(prev_pt["latitud"], prev_pt["longitud"], pt["latitud"], pt["longitud"])
            distancia_total += dist
            
            # Time difference in minutes (cap telemetry gaps > 15 min so signal loss doesn't inflate engine hours)
            dt_mins = (pt["timestamp"] - prev_pt["timestamp"]).total_seconds() / 60.0
            
            if 0 < dt_mins <= 15.0 and prev_pt["ignicion"]:
                tiempo_encendido_minutos += dt_mins
                
        # Stop logic: If speed is 0 or ignition is false
        is_stopped = pt["velocidad"] == 0 or not pt["ignicion"]
        
        if is_stopped:
            if stop_start_time is None:
                stop_start_time = pt["timestamp"]
                stop_lat = pt["latitud"]
                stop_lon = pt["longitud"]
        else:
            if stop_start_time is not None:
                duracion = (pt["timestamp"] - stop_start_time).total_seconds() / 60.0
                if duracion >= 3.0: # Only count stops longer than 3 minutes
                    paradas.append({
                        "latitud": stop_lat,
                        "longitud": stop_lon,
                        "timestamp_inicio": stop_start_time,
                        "timestamp_fin": pt["timestamp"],
                        "duracion_minutos": round(duracion, 2)
                    })
                stop_start_time = None
                
    # Close any ongoing stop at the end of the data
    if stop_start_time is not None:
        last_lec = lecturas[-1]
        duracion = (last_lec.timestamp - stop_start_time).total_seconds() / 60.0
        if duracion >= 3.0:
            paradas.append({
                "latitud": stop_lat,
                "longitud": stop_lon,
                "timestamp_inicio": stop_start_time,
                "timestamp_fin": last_lec.timestamp,
                "duracion_minutos": round(duracion, 2)
            })

    # Average speed
    total_time_hours = (lecturas[-1].timestamp - lecturas[0].timestamp).total_seconds() / 3600.0
    velocidad_promedio = (distancia_total / total_time_hours) if total_time_hours > 0 else 0.0
    tiempo_detenido_minutos = round(sum(p['duracion_minutos'] for p in paradas), 2)

    return {
        "coordenadas": coordenadas,
        "estadisticas": {
            "distancia_km": round(distancia_total, 2),
            "velocidad_maxima": velocidad_maxima,
            "velocidad_promedio": round(velocidad_promedio, 2),
            "tiempo_encendido_minutos": round(tiempo_encendido_minutos, 2),
            "tiempo_detenido_minutos": tiempo_detenido_minutos,
            "total_paradas": len(paradas)
        },
        "paradas": paradas
    }
