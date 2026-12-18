from fastapi import FastAPI, WebSocket, WebSocketDisconnect, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
import asyncio
import os
from contextlib import asynccontextmanager
from jose import jwt, JWTError
from app.api import auth, vehiculos, alertas, dispositivos, conductores, dashboard, reportes, usuarios, empresas, particulares, pwa, distribuidores
from app.websockets.manager import manager
from app.core.config import settings
from app.db.database import engine, Base, SessionLocal
from app.db import models
from datetime import datetime, timedelta
from sqlalchemy import inspect, text
from app.services.tcp_listener import start_tcp_server

# Ensure upload directories exist
os.makedirs("uploads/logos", exist_ok=True)
os.makedirs("uploads/banners", exist_ok=True)

# Create tables on startup
Base.metadata.create_all(bind=engine)

def ensure_subscription_columns():
    """Agrega de forma segura e idempotente las columnas de suscripción y diagnóstico si no existen."""
    try:
        inspector = inspect(engine)
        tables = set(inspector.get_table_names())
        with engine.begin() as conn:
            if "empresas" in tables:
                cols = {c["name"] for c in inspector.get_columns("empresas")}
                if "plan_servicio" not in cols:
                    conn.execute(text("ALTER TABLE empresas ADD COLUMN plan_servicio VARCHAR(30) DEFAULT 'mensual'"))
                if "fecha_vencimiento" not in cols:
                    conn.execute(text("ALTER TABLE empresas ADD COLUMN fecha_vencimiento DATE NULL"))
                if "corte_automatico" not in cols:
                    conn.execute(text("ALTER TABLE empresas ADD COLUMN corte_automatico BOOLEAN DEFAULT TRUE"))
                if "distribuidor_id" not in cols:
                    conn.execute(text("ALTER TABLE empresas ADD COLUMN distribuidor_id INT NULL"))
            if "usuarios" in tables:
                ucols = {c["name"] for c in inspector.get_columns("usuarios")}
                if "distribuidor_id" not in ucols:
                    conn.execute(text("ALTER TABLE usuarios ADD COLUMN distribuidor_id INT NULL"))
                if engine.dialect.name in {"mysql", "mariadb"}:
                    conn.execute(text("ALTER TABLE usuarios MODIFY COLUMN rol ENUM('superadmin','distribuidor','admin','operador','propietario') DEFAULT 'operador'"))
            if "dispositivos" in tables:
                dcols = {c["name"] for c in inspector.get_columns("dispositivos")}
                if "distribuidor_id" not in dcols:
                    conn.execute(text("ALTER TABLE dispositivos ADD COLUMN distribuidor_id INT NULL"))
                if "ultima_conexion" not in dcols:
                    conn.execute(text("ALTER TABLE dispositivos ADD COLUMN ultima_conexion DATETIME NULL"))
                if "plan_sim" not in dcols:
                    conn.execute(text("ALTER TABLE dispositivos ADD COLUMN plan_sim VARCHAR(150) NULL"))
                if "costo_sim" not in dcols:
                    conn.execute(text("ALTER TABLE dispositivos ADD COLUMN costo_sim FLOAT NULL"))
                if "fecha_activacion_sim" not in dcols:
                    conn.execute(text("ALTER TABLE dispositivos ADD COLUMN fecha_activacion_sim DATE NULL"))
                if "fecha_vencimiento_sim" not in dcols:
                    conn.execute(text("ALTER TABLE dispositivos ADD COLUMN fecha_vencimiento_sim DATE NULL"))
                if "apn_sim" not in dcols:
                    conn.execute(text("ALTER TABLE dispositivos ADD COLUMN apn_sim VARCHAR(100) NULL"))
                if "tiene_corte_motor" not in dcols:
                    conn.execute(text("ALTER TABLE dispositivos ADD COLUMN tiene_corte_motor BOOLEAN DEFAULT FALSE"))
                if engine.dialect.name in {"mysql", "mariadb"}:
                    conn.execute(text("ALTER TABLE dispositivos MODIFY COLUMN numero_sim VARCHAR(30) NULL"))
            if "alertas_panico" in tables:
                acols = {c["name"] for c in inspector.get_columns("alertas_panico")}
                if "usuario_objetivo_id" not in acols:
                    conn.execute(text("ALTER TABLE alertas_panico ADD COLUMN usuario_objetivo_id INT NULL"))
            if "usuario_resguardos" in tables:
                urcols = {c["name"] for c in inspector.get_columns("usuario_resguardos")}
                if "encendido_pendiente_at" not in urcols:
                    conn.execute(text("ALTER TABLE usuario_resguardos ADD COLUMN encendido_pendiente_at DATETIME NULL"))
            if engine.dialect.name in {"mysql", "mariadb"}:
                if "lecturas_gps" in tables:
                    lcols = {c["name"]: str(c["type"]).lower() for c in inspector.get_columns("lecturas_gps")}
                    if "double" not in lcols.get("latitud", "") or "double" not in lcols.get("longitud", ""):
                        conn.execute(text("ALTER TABLE lecturas_gps MODIFY COLUMN latitud DOUBLE NOT NULL, MODIFY COLUMN longitud DOUBLE NOT NULL"))
                if "alertas_panico" in tables:
                    acols_t = {c["name"]: str(c["type"]).lower() for c in inspector.get_columns("alertas_panico")}
                    if "double" not in acols_t.get("latitud", "") or "double" not in acols_t.get("longitud", ""):
                        conn.execute(text("ALTER TABLE alertas_panico MODIFY COLUMN latitud DOUBLE NOT NULL, MODIFY COLUMN longitud DOUBLE NOT NULL"))
                if "usuario_resguardos" in tables:
                    rcols_t = {c["name"]: str(c["type"]).lower() for c in inspector.get_columns("usuario_resguardos")}
                    if "double" not in rcols_t.get("lat", "") or "double" not in rcols_t.get("lng", ""):
                        conn.execute(text("ALTER TABLE usuario_resguardos MODIFY COLUMN lat DOUBLE NULL, MODIFY COLUMN lng DOUBLE NULL"))
    except Exception as exc:
        print(f"[DB MIGRATION WARN] ensure_subscription_columns: {exc}", flush=True)

ensure_subscription_columns()

def ensure_vehicle_lifecycle_columns():
    columns = {column["name"] for column in inspect(engine).get_columns("vehiculos")}
    datetime_type = "DATETIME(6)" if engine.dialect.name in {"mysql", "mariadb"} else "DATETIME"
    with engine.begin() as conn:
        if "gps_asignado_at" not in columns:
            conn.execute(text(f"ALTER TABLE vehiculos ADD COLUMN gps_asignado_at {datetime_type} NULL"))
        if "baja_individual_at" not in columns:
            conn.execute(text("ALTER TABLE vehiculos ADD COLUMN baja_individual_at DATETIME NULL"))
        if "modo_resguardo" not in columns:
            conn.execute(text("ALTER TABLE vehiculos ADD COLUMN modo_resguardo BOOLEAN DEFAULT FALSE"))
        if "resguardo_lat" not in columns:
            conn.execute(text("ALTER TABLE vehiculos ADD COLUMN resguardo_lat FLOAT NULL"))
        if "resguardo_lng" not in columns:
            conn.execute(text("ALTER TABLE vehiculos ADD COLUMN resguardo_lng FLOAT NULL"))
        if "resguardo_radio_m" not in columns:
            conn.execute(text("ALTER TABLE vehiculos ADD COLUMN resguardo_radio_m INT DEFAULT 50"))
        if "resguardo_activado_at" not in columns:
            conn.execute(text("ALTER TABLE vehiculos ADD COLUMN resguardo_activado_at DATETIME NULL"))
        if "motor_cortado" not in columns:
            conn.execute(text("ALTER TABLE vehiculos ADD COLUMN motor_cortado BOOLEAN DEFAULT FALSE"))

ensure_vehicle_lifecycle_columns()

def purge_old_gps_readings(retention_days: int = 180):
    """Limpia lecturas crudas de GPS con más de 180 días (6 meses) para mantener la base de datos ligera y veloz."""
    try:
        cutoff = datetime.utcnow() - timedelta(days=retention_days)
        with SessionLocal() as db:
            deleted = db.query(models.LecturaGPS).filter(models.LecturaGPS.timestamp < cutoff).delete(synchronize_session=False)
            db.commit()
            if deleted:
                print(f"[DB MAINTENANCE] Limpieza automática completada: {deleted} lecturas GPS antiguas (> {retention_days} días) depuradas.", flush=True)
    except Exception as exc:
        print(f"[DB MAINTENANCE WARN] Error en limpieza automática de lecturas: {exc}", flush=True)

async def maintenance_cleanup_loop():
    """Ejecuta la limpieza de lecturas antiguas (> 180 días) una vez cada 24 horas en segundo plano."""
    await asyncio.sleep(30)
    while True:
        await asyncio.to_thread(purge_old_gps_readings, 180)
        await asyncio.sleep(86400)


def check_resguardo_signal_loss_sync():
    """
    Vigilante Anti-Jammer en el servidor (100% aislado por usuario):
    Revisa únicamente los registros activos en `usuario_resguardos` cuyo GPS estaba en línea
    y perdió señal súbitamente por más de 6 minutos (ventana 6 a 30 min), notificando
    EXCLUSIVAMENTE al usuario dueño de ese escudo.
    """
    from app.services.push_service import send_web_push_sync

    now_utc = datetime.utcnow()
    alerts_to_notify = []
    try:
        with SessionLocal() as db:
            armed_rows = (
                db.query(models.UsuarioResguardo, models.Vehiculo, models.Usuario)
                .join(models.Vehiculo, models.UsuarioResguardo.vehiculo_id == models.Vehiculo.id)
                .join(models.Usuario, models.UsuarioResguardo.usuario_id == models.Usuario.id)
                .filter(
                    models.UsuarioResguardo.activo == True,
                    models.Vehiculo.activo == True,
                    models.Vehiculo.dispositivo_id.isnot(None),
                    models.Usuario.activo == True,
                )
                .all()
            )
            by_vehicle = {}
            for ur, v, u in armed_rows:
                by_vehicle.setdefault(v.id, {"vehiculo": v, "entries": []})["entries"].append((ur, u))

            for _vid, bundle in by_vehicle.items():
                v = bundle["vehiculo"]
                dev = v.dispositivo
                if not dev or not dev.activo or not dev.ultima_conexion:
                    continue
                offline_secs = (now_utc - dev.ultima_conexion).total_seconds()
                if offline_secs < 360 or offline_secs > 1800:
                    continue

                eligible = [
                    (ur, u)
                    for ur, u in bundle["entries"]
                    if dev.ultima_conexion >= ((ur.activado_at or now_utc) - timedelta(minutes=10))
                ]
                if not eligible:
                    continue

                for ur, u in eligible:
                    existing = (
                        db.query(models.AlertaPanico)
                        .filter(
                            models.AlertaPanico.vehiculo_id == v.id,
                            models.AlertaPanico.usuario_objetivo_id == u.id,
                            models.AlertaPanico.tipo == "jammer",
                            models.AlertaPanico.fecha_hora >= (ur.activado_at or now_utc),
                        )
                        .first()
                    )
                    if existing:
                        continue

                    lat = ur.lat or 0.0
                    lng = ur.lng or 0.0
                    obs = (
                        f"Pérdida súbita de señal GPS/4G ({int(offline_secs // 60)} min sin respuesta) "
                        f"durante Modo Resguardo. Posible inhibidor de señal (Jammer) o zona blindada."
                    )
                    alerta = models.AlertaPanico(
                        vehiculo_id=v.id,
                        usuario_objetivo_id=u.id,
                        latitud=lat,
                        longitud=lng,
                        estado="pendiente",
                        tipo="jammer",
                        fecha_hora=now_utc,
                        observaciones_atencion=obs,
                    )
                    db.add(alerta)
                    db.flush()
                    alerts_to_notify.append(
                        {
                            "alerta_id": alerta.id,
                            "empresa_id": v.empresa_id,
                            "vehiculo_id": v.id,
                            "placa": v.placa,
                            "conductor": v.conductor.nombre if v.conductor else "Titular / Unidad",
                            "latitud": lat,
                            "longitud": lng,
                            "fecha_hora": now_utc.isoformat() + "Z",
                            "offline_mins": int(offline_secs // 60),
                            "target_user_id": u.id,
                        }
                    )
            if alerts_to_notify:
                db.commit()
    except Exception as exc:
        print(f"[RESGUARDO WATCHDOG WARN] {exc}", flush=True)
        return

    for item in alerts_to_notify:
        uid = item["target_user_id"]
        manager.notify_user_sync(
            uid,
            {
                "type": "resguardo_alert",
                "alerta_id": item["alerta_id"],
                "vehiculo_id": item["vehiculo_id"],
                "placa": item["placa"],
                "conductor": item["conductor"],
                "latitud": item["latitud"],
                "longitud": item["longitud"],
                "tipo": "jammer",
                "fecha_hora": item["fecha_hora"],
                "message": f"¡Posible inhibidor de señal (Jammer)! {item['placa']} perdió conexión hace {item['offline_mins']} min en Modo Resguardo.",
            },
        )
        send_web_push_sync(
            empresa_id=item["empresa_id"],
            title=f"🟣 ¡POSIBLE JAMMER / SIN SEÑAL! ({item['placa']})",
            body=f"Pérdida súbita de señal ({item['offline_mins']} min) en Modo Resguardo. Verifica tu unidad de inmediato.",
            url="/monitoreo",
            tag=f"copai-jammer-{item['vehiculo_id']}",
            target_user_id=uid,
        )


async def resguardo_watchdog_loop():
    """Vigila cada 60s vehículos en Modo Resguardo para detectar pérdida súbita de señal (posible Jammer)."""
    await asyncio.sleep(45)
    while True:
        await asyncio.to_thread(check_resguardo_signal_loss_sync)
        await asyncio.sleep(60)


@asynccontextmanager
async def lifespan(app: FastAPI):
    manager.set_loop(asyncio.get_running_loop())
    from app.services.push_service import get_or_create_vapid_keys, init_firebase_admin
    get_or_create_vapid_keys()
    init_firebase_admin()
    # Start the Teltonika TCP Server in the background
    # Nota: Anti-Jammer opera exclusivamente por detección RF real de hardware Teltonika (AVL ID 249, 24/7),
    # sin watchdog de 6 min sin señal que generaba falsas alarmas al desconectar, dormir (Deep Sleep) o estacionar en sótano.
    tcp_task = asyncio.create_task(start_tcp_server(host='0.0.0.0', port=5000))
    cleanup_task = asyncio.create_task(maintenance_cleanup_loop())
    yield
    # Cancel tasks on shutdown
    tcp_task.cancel()
    cleanup_task.cancel()
    for bg_task in (tcp_task, cleanup_task):
        try:
            await bg_task
        except asyncio.CancelledError:
            pass

app = FastAPI(title=settings.PROJECT_NAME, lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Mount static uploads
app.mount("/uploads", StaticFiles(directory="uploads"), name="uploads")

app.include_router(auth.router, prefix="/api/auth", tags=["auth"])
app.include_router(dashboard.router, prefix="/api/dashboard", tags=["dashboard"])
app.include_router(empresas.router, prefix="/api/empresas", tags=["empresas"])
app.include_router(distribuidores.router, prefix="/api/distribuidores", tags=["distribuidores"])
app.include_router(particulares.router, prefix="/api/particulares", tags=["particulares"])
app.include_router(dispositivos.router, prefix="/api/dispositivos", tags=["dispositivos"])
app.include_router(conductores.router, prefix="/api/conductores", tags=["conductores"])
app.include_router(vehiculos.router, prefix="/api/vehiculos", tags=["vehiculos"])
app.include_router(alertas.router, prefix="/api/alertas", tags=["alertas"])
app.include_router(reportes.router, prefix="/api/reportes", tags=["reportes"])
app.include_router(usuarios.router, prefix="/api/usuarios", tags=["usuarios"])
app.include_router(pwa.router, prefix="/api/pwa", tags=["pwa"])


@app.websocket("/ws/flota/{empresa_id}")
async def websocket_endpoint(websocket: WebSocket, empresa_id: int, token: str = None):
    # Verify JWT Token and live account/company status before accepting connection
    if not token:
        await websocket.close(code=status.WS_1008_POLICY_VIOLATION)
        return
        
    try:
        from app.api.deps import is_user_access_allowed
        payload = jwt.decode(
            token,
            settings.SECRET_KEY,
            algorithms=[settings.ALGORITHM],
            options={"verify_exp": False},
        )
        if payload.get("type") == "password_reset":
            await websocket.close(code=status.WS_1008_POLICY_VIOLATION)
            return
        user_email = payload.get("sub")
        user_id = payload.get("user_id")
        if not user_email and user_id is None:
            await websocket.close(code=status.WS_1008_POLICY_VIOLATION)
            return
        with SessionLocal() as db:
            db_user = None
            if user_id is not None:
                db_user = db.query(models.Usuario).filter(models.Usuario.id == int(user_id)).first()
            if db_user is None and user_email:
                db_user = db.query(models.Usuario).filter(models.Usuario.email == user_email).first()
            if not is_user_access_allowed(db_user):
                await websocket.close(code=status.WS_1008_POLICY_VIOLATION)
                return
            live_user_id = db_user.id
            user_empresa_id = db_user.empresa_id
            user_distribuidor_id = db_user.distribuidor_id
            user_rol = db_user.rol
            user_allowed_vids = None
            if user_rol == 'propietario':
                user_allowed_vids = {
                    int(r[0])
                    for r in db.query(models.UsuarioVehiculo.vehiculo_id)
                    .filter(models.UsuarioVehiculo.usuario_id == db_user.id)
                    .all()
                }
        if user_rol == 'distribuidor':
            if user_distribuidor_id is None:
                await websocket.close(code=status.WS_1008_POLICY_VIOLATION)
                return
        elif user_rol != 'superadmin':
            if user_empresa_id is None or int(user_empresa_id) != empresa_id:
                await websocket.close(code=status.WS_1008_POLICY_VIOLATION)
                return
    except (JWTError, Exception):
        await websocket.close(code=status.WS_1008_POLICY_VIOLATION)
        return

    is_superadmin = (user_rol == 'superadmin')
    ws_dist_id = user_distribuidor_id if user_rol == 'distribuidor' else None
    await manager.connect(
        websocket,
        empresa_id,
        is_superadmin=is_superadmin,
        user_id=live_user_id,
        distribuidor_id=ws_dist_id,
        user_rol=user_rol,
        allowed_vehiculo_ids=user_allowed_vids,
    )
    try:
        while True:
            data = await websocket.receive_text()
    except WebSocketDisconnect:
        manager.disconnect(websocket, empresa_id)


@app.get("/")
def read_root():
    return {"message": "Teltonika IoT Platform API"}
