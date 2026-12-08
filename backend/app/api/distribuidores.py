import os
import uuid
from datetime import timedelta
from typing import List, Optional

from fastapi import APIRouter, BackgroundTasks, Depends, File, HTTPException, UploadFile
from sqlalchemy.orm import Session

from app.api.deps import get_db, require_role
from app.api.empresas import DIAS_POR_PLAN, calcular_fecha_vencimiento_inicial, calcular_info_suscripcion, hoy_peru
from app.core import security
from app.db import models, schemas
from app.services.email_service import send_welcome_email
from app.websockets.manager import manager

router = APIRouter()


def _serialize_distribuidor(db: Session, dist: models.Distribuidor) -> schemas.DistribuidorOut:
    sub_info = calcular_info_suscripcion(dist)
    out = schemas.DistribuidorOut.model_validate(dist)
    out.plan_servicio = sub_info["plan_servicio"]
    out.fecha_vencimiento = sub_info["fecha_vencimiento"]
    out.corte_automatico = sub_info["corte_automatico"]
    out.dias_restantes = sub_info["dias_restantes"]
    out.estado_suscripcion = sub_info["estado_suscripcion"]

    emp_rows = db.query(models.Empresa.id, models.Empresa.tipo).filter(
        models.Empresa.distribuidor_id == dist.id
    ).all()
    emp_ids = [r[0] for r in emp_rows]
    out.total_empresas = sum(1 for _, t in emp_rows if (t or "flota") != "particular")
    out.total_particulares = sum(1 for _, t in emp_rows if (t or "flota") == "particular")

    out.total_dispositivos = db.query(models.Dispositivo).filter(
        models.Dispositivo.distribuidor_id == dist.id,
        models.Dispositivo.activo == True,
    ).count()
    out.dispositivos_disponibles = db.query(models.Dispositivo).filter(
        models.Dispositivo.distribuidor_id == dist.id,
        models.Dispositivo.activo == True,
        models.Dispositivo.estado == "disponible",
    ).count()
    out.total_vehiculos = (
        db.query(models.Vehiculo)
        .filter(models.Vehiculo.empresa_id.in_(emp_ids), models.Vehiculo.activo == True)
        .count()
        if emp_ids
        else 0
    )

    principal = (
        db.query(models.Usuario)
        .filter(
            models.Usuario.distribuidor_id == dist.id,
            models.Usuario.rol == "distribuidor",
        )
        .order_by(models.Usuario.id.asc())
        .first()
    )
    if principal:
        out.usuario_principal_email = principal.email
        out.usuario_principal_nombre = principal.nombre

    return out


@router.get("/", response_model=List[schemas.DistribuidorOut])
def listar_distribuidores(
    db: Session = Depends(get_db),
    current_user: models.Usuario = Depends(require_role(["superadmin"])),
):
    rows = db.query(models.Distribuidor).order_by(models.Distribuidor.id.desc()).all()
    return [_serialize_distribuidor(db, d) for d in rows]


@router.get("/{distribuidor_id}", response_model=schemas.DistribuidorOut)
def obtener_distribuidor(
    distribuidor_id: int,
    db: Session = Depends(get_db),
    current_user: models.Usuario = Depends(require_role(["superadmin"])),
):
    dist = db.query(models.Distribuidor).filter(models.Distribuidor.id == distribuidor_id).first()
    if not dist:
        raise HTTPException(status_code=404, detail="Distribuidor no encontrado")
    return _serialize_distribuidor(db, dist)


@router.post("/", response_model=schemas.DistribuidorOut, status_code=201)
def crear_distribuidor(
    payload: schemas.DistribuidorCreate,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    current_user: models.Usuario = Depends(require_role(["superadmin"])),
):
    nombre = payload.nombre.strip()
    if not nombre:
        raise HTTPException(status_code=400, detail="El nombre del distribuidor es obligatorio")

    email_user = payload.usuario_email.strip().lower()
    if db.query(models.Usuario).filter(models.Usuario.email == email_user).first():
        raise HTTPException(
            status_code=400,
            detail=f"El correo {email_user} ya está registrado en el sistema",
        )

    raw_pwd = (payload.usuario_password or "").strip()
    if len(raw_pwd) < 6:
        raise HTTPException(
            status_code=400,
            detail="La contraseña inicial del distribuidor debe tener al menos 6 caracteres",
        )

    plan_clean = (payload.plan_servicio or "anual").lower().strip()
    fecha_venc = calcular_fecha_vencimiento_inicial(plan_clean, payload.fecha_vencimiento)

    dist = models.Distribuidor(
        nombre=nombre,
        ruc_dni=payload.ruc_dni.strip() if payload.ruc_dni else None,
        email_contacto=(payload.email_contacto or email_user).strip().lower(),
        telefono=payload.telefono.strip() if payload.telefono else None,
        logo_url=payload.logo_url,
        color_primario=payload.color_primario or "#0F172A",
        plan_servicio=plan_clean,
        fecha_vencimiento=fecha_venc,
        corte_automatico=True if payload.corte_automatico is None else payload.corte_automatico,
        activo=True,
    )
    db.add(dist)
    db.flush()

    user = models.Usuario(
        empresa_id=None,
        distribuidor_id=dist.id,
        email=email_user,
        password_hash=security.get_password_hash(raw_pwd),
        nombre=payload.usuario_nombre.strip(),
        rol="distribuidor",
        activo=True,
    )
    db.add(user)
    db.commit()
    db.refresh(dist)

    background_tasks.add_task(
        send_welcome_email,
        to_email=email_user,
        nombre=user.nombre,
        password_temp=raw_pwd,
        entidad_o_placa=dist.nombre,
        tipo="distribuidor",
    )

    return _serialize_distribuidor(db, dist)


@router.put("/{distribuidor_id}", response_model=schemas.DistribuidorOut)
def actualizar_distribuidor(
    distribuidor_id: int,
    payload: schemas.DistribuidorUpdate,
    db: Session = Depends(get_db),
    current_user: models.Usuario = Depends(require_role(["superadmin"])),
):
    dist = db.query(models.Distribuidor).filter(models.Distribuidor.id == distribuidor_id).first()
    if not dist:
        raise HTTPException(status_code=404, detail="Distribuidor no encontrado")

    was_active = dist.activo
    update_data = payload.model_dump(exclude_unset=True)
    for k, v in update_data.items():
        setattr(dist, k, v)

    db.commit()
    db.refresh(dist)

    if was_active and not dist.activo:
        manager.revoke_distribuidor_sync(dist.id)
        emp_ids = [r[0] for r in db.query(models.Empresa.id).filter(models.Empresa.distribuidor_id == dist.id).all()]
        for eid in emp_ids:
            manager.revoke_empresa_sync(eid)

    return _serialize_distribuidor(db, dist)


@router.post("/{distribuidor_id}/suscripcion", response_model=schemas.DistribuidorOut)
def gestionar_suscripcion_distribuidor(
    distribuidor_id: int,
    req: schemas.SuscripcionAccionRequest,
    db: Session = Depends(get_db),
    current_user: models.Usuario = Depends(require_role(["superadmin"])),
):
    dist = db.query(models.Distribuidor).filter(models.Distribuidor.id == distribuidor_id).first()
    if not dist:
        raise HTTPException(status_code=404, detail="Distribuidor no encontrado")

    accion = (req.accion or "renovar").lower().strip()
    if accion == "suspender":
        dist.activo = False
    elif accion == "reactivar":
        dist.activo = True
        if req.fecha_vencimiento is not None:
            dist.fecha_vencimiento = req.fecha_vencimiento
    elif accion == "renovar":
        plan = (req.plan_servicio or dist.plan_servicio or "anual").lower().strip()
        dist.plan_servicio = plan
        dist.activo = True
        if req.corte_automatico is not None:
            dist.corte_automatico = req.corte_automatico
        if req.fecha_vencimiento is not None:
            dist.fecha_vencimiento = req.fecha_vencimiento
        elif plan == "ilimitado":
            dist.fecha_vencimiento = None
        else:
            dias = DIAS_POR_PLAN.get(plan, 365)
            hoy = hoy_peru()
            base = dist.fecha_vencimiento if (dist.fecha_vencimiento and dist.fecha_vencimiento > hoy) else hoy
            dist.fecha_vencimiento = base + timedelta(days=dias)
    elif accion == "configurar":
        if req.plan_servicio:
            dist.plan_servicio = req.plan_servicio.lower().strip()
        if req.fecha_vencimiento is not None:
            dist.fecha_vencimiento = req.fecha_vencimiento
        if req.corte_automatico is not None:
            dist.corte_automatico = req.corte_automatico

    db.commit()
    db.refresh(dist)

    if not dist.activo:
        manager.revoke_distribuidor_sync(dist.id)
        emp_ids = [r[0] for r in db.query(models.Empresa.id).filter(models.Empresa.distribuidor_id == dist.id).all()]
        for eid in emp_ids:
            manager.revoke_empresa_sync(eid)

    return _serialize_distribuidor(db, dist)


@router.post("/{distribuidor_id}/upload-logo")
async def subir_logo_distribuidor(
    distribuidor_id: int,
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    current_user: models.Usuario = Depends(require_role(["superadmin"])),
):
    dist = db.query(models.Distribuidor).filter(models.Distribuidor.id == distribuidor_id).first()
    if not dist:
        raise HTTPException(status_code=404, detail="Distribuidor no encontrado")

    ext = os.path.splitext(file.filename or "")[1].lower()
    if ext not in {".png", ".jpg", ".jpeg", ".webp", ".svg"}:
        raise HTTPException(status_code=400, detail="Formato de imagen no permitido (usa PNG, JPG, WEBP o SVG)")

    os.makedirs("uploads/logos", exist_ok=True)
    filename = f"dist_{distribuidor_id}_{uuid.uuid4().hex[:8]}{ext}"
    filepath = os.path.join("uploads/logos", filename)
    content = await file.read()
    with open(filepath, "wb") as f:
        f.write(content)

    dist.logo_url = f"/uploads/logos/{filename}"
    db.commit()
    db.refresh(dist)
    return {"logo_url": dist.logo_url}


@router.post("/{distribuidor_id}/asignar-dispositivos")
def asignar_dispositivos_a_distribuidor(
    distribuidor_id: int,
    payload: schemas.DistribuidorAsignarDispositivos,
    db: Session = Depends(get_db),
    current_user: models.Usuario = Depends(require_role(["superadmin"])),
):
    """Transfiere dispositivos GPS disponibles del almacén CopAI al stock de este Distribuidor."""
    dist = db.query(models.Distribuidor).filter(models.Distribuidor.id == distribuidor_id).first()
    if not dist:
        raise HTTPException(status_code=404, detail="Distribuidor no encontrado")

    if not payload.dispositivo_ids:
        raise HTTPException(status_code=400, detail="Selecciona al menos un dispositivo GPS")

    devices = (
        db.query(models.Dispositivo)
        .filter(models.Dispositivo.id.in_(payload.dispositivo_ids), models.Dispositivo.activo == True)
        .all()
    )
    if not devices:
        raise HTTPException(status_code=404, detail="No se encontraron dispositivos válidos")

    assigned = 0
    for dev in devices:
        # Verificar que no esté actualmente instalado en un vehículo
        veh = db.query(models.Vehiculo).filter(models.Vehiculo.dispositivo_id == dev.id, models.Vehiculo.activo == True).first()
        if veh:
            raise HTTPException(
                status_code=400,
                detail=f"El GPS {dev.imei} está instalado en el vehículo {veh.placa}. Desvincúlalo primero antes de transferirlo.",
            )
        dev.distribuidor_id = dist.id
        dev.empresa_id = None
        dev.estado = "disponible"
        assigned += 1

    db.commit()
    return {
        "message": f"Se asignaron {assigned} dispositivo(s) GPS al stock de {dist.nombre}",
        "asignados": assigned,
    }


@router.delete("/{distribuidor_id}/dispositivos/{dispositivo_id}")
def retirar_dispositivo_de_distribuidor(
    distribuidor_id: int,
    dispositivo_id: int,
    db: Session = Depends(get_db),
    current_user: models.Usuario = Depends(require_role(["superadmin"])),
):
    """Devuelve un dispositivo GPS no vinculado del stock del Distribuidor al almacén central CopAI."""
    dev = (
        db.query(models.Dispositivo)
        .filter(
            models.Dispositivo.id == dispositivo_id,
            models.Dispositivo.distribuidor_id == distribuidor_id,
        )
        .first()
    )
    if not dev:
        raise HTTPException(status_code=404, detail="Dispositivo no encontrado en el stock de este distribuidor")

    veh = db.query(models.Vehiculo).filter(models.Vehiculo.dispositivo_id == dev.id, models.Vehiculo.activo == True).first()
    if veh:
        raise HTTPException(
            status_code=400,
            detail=f"El GPS {dev.imei} está actualmente instalado en la unidad {veh.placa}. Desvincúlalo primero.",
        )

    dev.distribuidor_id = None
    dev.empresa_id = None
    dev.estado = "disponible"
    db.commit()
    return {"message": f"Dispositivo {dev.imei} devuelto al almacén central de CopAI"}
