import os
import re
import subprocess
import unicodedata
from datetime import datetime, date, timedelta, timezone
from fastapi import APIRouter, Depends, HTTPException, status, Request, BackgroundTasks
from sqlalchemy.orm import Session
from typing import List, Optional

from app.api.deps import get_db, get_current_user, require_role, is_company_subscription_active, can_manage_empresa
from app.db import models, schemas
from app.core import security
from app.services.email_service import send_welcome_email
from app.websockets.manager import manager

router = APIRouter()

DIAS_POR_PLAN = {
    "mensual": 30,
    "trimestral": 90,
    "semestral": 180,
    "anual": 365,
    "ilimitado": None,
}

def hoy_peru() -> date:
    return datetime.now(timezone(timedelta(hours=-5))).date()

def calcular_fecha_vencimiento_inicial(plan_servicio: Optional[str], fecha_explicita: Optional[date] = None) -> Optional[date]:
    if fecha_explicita is not None:
        return fecha_explicita
    plan = (plan_servicio or "mensual").lower().strip()
    if plan == "ilimitado":
        return None
    dias = DIAS_POR_PLAN.get(plan, 30)
    return hoy_peru() + timedelta(days=dias)

def calcular_info_suscripcion(emp: models.Empresa) -> dict:
    plan = (getattr(emp, "plan_servicio", None) or "mensual").lower().strip()
    fecha_venc = getattr(emp, "fecha_vencimiento", None)
    corte_auto = getattr(emp, "corte_automatico", True)
    if corte_auto is None:
        corte_auto = True

    if not emp.activo:
        dias_rest = (fecha_venc - hoy_peru()).days if fecha_venc else None
        return {
            "plan_servicio": plan,
            "fecha_vencimiento": fecha_venc,
            "corte_automatico": corte_auto,
            "dias_restantes": dias_rest,
            "estado_suscripcion": "suspendido",
        }

    if plan == "ilimitado" or fecha_venc is None:
        return {
            "plan_servicio": plan,
            "fecha_vencimiento": fecha_venc,
            "corte_automatico": corte_auto,
            "dias_restantes": None,
            "estado_suscripcion": "ilimitado",
        }

    dias_rest = (fecha_venc - hoy_peru()).days
    if dias_rest < 0:
        estado = "vencido"
    elif dias_rest <= 5:
        estado = "por_vencer"
    else:
        estado = "al_dia"

    return {
        "plan_servicio": plan,
        "fecha_vencimiento": fecha_venc,
        "corte_automatico": corte_auto,
        "dias_restantes": dias_rest,
        "estado_suscripcion": estado,
    }

def slugify(text: str) -> str:
    """Converts a company name to a URL-safe unique slug."""
    text = unicodedata.normalize('NFKD', text).encode('ascii', 'ignore').decode('ascii')
    text = re.sub(r'[^\w\s-]', '', text).strip().lower()
    return re.sub(r'[-\s]+', '-', text)

def ensure_subdomain_ssl(slug: str, db: Session) -> bool:
    """
    Asegura automáticamente que el subdominio <slug>.industriascopai.com esté incluido
    en el certificado SSL Let's Encrypt del servidor y recarga Nginx al crear/editar empresa.
    """
    if not slug or os.name == 'nt':
        return False

    clean_slug = re.sub(r'[^a-z0-9-]', '', slug.lower().strip()).strip('-')
    if not clean_slug or clean_slug in ('www', 'copai', 'copai-central', 'industriascopai'):
        return False

    target_domain = f"{clean_slug}.industriascopai.com"
    cert_path = "/etc/letsencrypt/live/industriascopai.com/fullchain.pem"

    try:
        check_res = subprocess.run(
            ["sudo", "-n", "openssl", "x509", "-in", cert_path, "-noout", "-ext", "subjectAltName"],
            capture_output=True, text=True, timeout=5
        )
        existing_domains = set()
        if check_res.returncode == 0 and check_res.stdout:
            for match in re.findall(r'DNS:([a-z0-9.-]+)', check_res.stdout.lower()):
                existing_domains.add(match)
            if target_domain in existing_domains:
                return True

        domains = {"industriascopai.com", "www.industriascopai.com", target_domain}
        domains.update(existing_domains)

        for row in db.query(models.Empresa.slug).all():
            emp_slug = re.sub(r'[^a-z0-9-]', '', (row[0] or '').lower().strip()).strip('-')
            if emp_slug and emp_slug not in ('www', 'copai', 'copai-central', 'industriascopai'):
                domains.add(f"{emp_slug}.industriascopai.com")

        ordered_domains = ["industriascopai.com", "www.industriascopai.com"] + sorted(
            d for d in domains if d not in ("industriascopai.com", "www.industriascopai.com")
        )

        cmd = [
            "sudo", "-n", "certbot", "certonly", "--webroot", "-w", "/var/www/copay/html",
            "--cert-name", "industriascopai.com", "--expand",
            "--agree-tos", "--email", "cristhianllanque65@gmail.com", "--non-interactive"
        ]
        for d in ordered_domains:
            cmd.extend(["-d", d])

        print(f"[COPAI SSL] Emitiendo/ampliando certificado HTTPS para: {target_domain}...", flush=True)
        cert_res = subprocess.run(cmd, capture_output=True, text=True, timeout=45)
        if cert_res.returncode == 0:
            subprocess.run(["sudo", "-n", "systemctl", "reload", "nginx"], timeout=10)
            print(f"[COPAI SSL] Certificado HTTPS activado y Nginx recargado para {target_domain}", flush=True)
            return True
        else:
            print(f"[COPAI SSL WARN] No se pudo ampliar certificado para {target_domain}: {cert_res.stderr}", flush=True)
            return False
    except Exception as exc:
        print(f"[COPAI SSL ERROR] Excepción al aprovisionar SSL para {target_domain}: {exc}", flush=True)
        return False

@router.get("/", response_model=List[schemas.EmpresaOut])
def list_empresas(
    tipo: Optional[str] = None,
    db: Session = Depends(get_db),
    current_user: models.Usuario = Depends(get_current_user),
    scope: Optional[str] = None,
    distribuidor_id: Optional[int] = None,
):
    query = db.query(models.Empresa)
    if tipo:
        query = query.filter(models.Empresa.tipo == tipo)
    else:
        query = query.filter(models.Empresa.tipo != 'particular')

    if current_user.rol == 'distribuidor':
        query = query.filter(models.Empresa.distribuidor_id == current_user.distribuidor_id)
    elif current_user.rol != 'superadmin':
        query = query.filter(models.Empresa.id == current_user.empresa_id)
    else:
        if scope == 'copai':
            query = query.filter(models.Empresa.distribuidor_id.is_(None))
        elif scope == 'distribuidores':
            query = query.filter(models.Empresa.distribuidor_id.isnot(None))
        if distribuidor_id is not None:
            query = query.filter(models.Empresa.distribuidor_id == distribuidor_id)
        
    empresas = query.order_by(models.Empresa.id.desc()).all()
    result = []
    for emp in empresas:
        total_veh = db.query(models.Vehiculo).filter(models.Vehiculo.empresa_id == emp.id, models.Vehiculo.activo == True).count()
        total_disp = db.query(models.Dispositivo).filter(models.Dispositivo.empresa_id == emp.id, models.Dispositivo.activo == True).count()
        total_usr = db.query(models.Usuario).filter(models.Usuario.empresa_id == emp.id, models.Usuario.activo == True).count()
        
        sub_info = calcular_info_suscripcion(emp)
        emp_dict = schemas.EmpresaOut.model_validate(emp)
        emp_dict.distribuidor_nombre = emp.distribuidor.nombre if getattr(emp, "distribuidor", None) else None
        emp_dict.total_vehiculos = total_veh
        emp_dict.total_dispositivos = total_disp
        emp_dict.total_usuarios = total_usr
        emp_dict.plan_servicio = sub_info["plan_servicio"]
        emp_dict.fecha_vencimiento = sub_info["fecha_vencimiento"]
        emp_dict.corte_automatico = sub_info["corte_automatico"]
        emp_dict.dias_restantes = sub_info["dias_restantes"]
        emp_dict.estado_suscripcion = sub_info["estado_suscripcion"]
        result.append(emp_dict)
        
    return result

@router.get("/portal/{slug}", response_model=schemas.EmpresaPublicPortal)
def get_empresa_public_portal(
    slug: str,
    db: Session = Depends(get_db)
):
    """Obtiene los datos públicos de marca y presentación para la landing white-label del subdominio"""
    emp = db.query(models.Empresa).filter(
        models.Empresa.slug == slug.lower().strip()
    ).first()
    if not emp:
        raise HTTPException(status_code=404, detail="Empresa no encontrada")

    total_veh = db.query(models.Vehiculo).filter(
        models.Vehiculo.empresa_id == emp.id, 
        models.Vehiculo.activo == True
    ).count()

    return schemas.EmpresaPublicPortal(
        id=emp.id,
        nombre=emp.nombre,
        slug=emp.slug,
        logo_url=emp.logo_url,
        banner_url=emp.banner_url,
        color_primario=emp.color_primario or "#1E40AF",
        color_secundario=getattr(emp, 'color_secundario', None) or "#FFFFFF",
        color_terciario=getattr(emp, 'color_terciario', None),
        slogan=emp.slogan,
        servicios=emp.servicios,
        telefono=emp.telefono,
        documento=emp.documento,
        total_vehiculos=total_veh,
        limite_velocidad=emp.limite_velocidad or 90
    )

@router.get("/{empresa_id}", response_model=schemas.EmpresaOut)
def get_empresa(
    empresa_id: int,
    db: Session = Depends(get_db),
    current_user: models.Usuario = Depends(get_current_user)
):
    if not can_manage_empresa(db, current_user, empresa_id):
        raise HTTPException(status_code=403, detail="No tienes acceso a esta empresa")
        
    emp = db.query(models.Empresa).filter(models.Empresa.id == empresa_id).first()
    if not emp:
        raise HTTPException(status_code=404, detail="Empresa no encontrada")
        
    total_veh = db.query(models.Vehiculo).filter(models.Vehiculo.empresa_id == emp.id, models.Vehiculo.activo == True).count()
    total_disp = db.query(models.Dispositivo).filter(models.Dispositivo.empresa_id == emp.id, models.Dispositivo.activo == True).count()
    total_usr = db.query(models.Usuario).filter(models.Usuario.empresa_id == emp.id, models.Usuario.activo == True).count()
    
    sub_info = calcular_info_suscripcion(emp)
    emp_dict = schemas.EmpresaOut.model_validate(emp)
    emp_dict.total_vehiculos = total_veh
    emp_dict.total_dispositivos = total_disp
    emp_dict.total_usuarios = total_usr
    emp_dict.plan_servicio = sub_info["plan_servicio"]
    emp_dict.fecha_vencimiento = sub_info["fecha_vencimiento"]
    emp_dict.corte_automatico = sub_info["corte_automatico"]
    emp_dict.dias_restantes = sub_info["dias_restantes"]
    emp_dict.estado_suscripcion = sub_info["estado_suscripcion"]
    return emp_dict

import uuid
import os
from fastapi import UploadFile, File

@router.post("/upload-logo")
async def upload_logo(
    request: Request,
    file: UploadFile = File(...),
    current_user: models.Usuario = Depends(require_role(['superadmin', 'distribuidor', 'admin']))
):
    """Permite subir el logotipo PNG de una empresa directamente desde el equipo"""
    filename = file.filename.lower()
    if not filename.endswith('.png') or (file.content_type and 'png' not in file.content_type.lower()):
        raise HTTPException(
            status_code=400,
            detail="Formato de imagen inválido. Solo se admiten archivos en formato PNG (.png)."
        )

    os.makedirs("uploads/logos", exist_ok=True)
    unique_filename = f"logo_{uuid.uuid4().hex[:10]}.png"
    filepath = os.path.join("uploads", "logos", unique_filename)

    content = await file.read()
    with open(filepath, "wb") as f:
        f.write(content)

    logo_url = f"/uploads/logos/{unique_filename}"
    return {"logo_url": logo_url, "filename": file.filename}

@router.post("/upload-banner")
async def upload_banner(
    request: Request,
    file: UploadFile = File(...),
    current_user: models.Usuario = Depends(require_role(['superadmin', 'distribuidor', 'admin']))
):
    """Permite subir la foto panorámica o video corto en bucle (PNG, JPG, WEBP, MP4, WEBM)"""
    filename = file.filename.lower()
    allowed_exts = ('.png', '.jpg', '.jpeg', '.webp', '.mp4', '.webm')
    if not any(filename.endswith(ext) for ext in allowed_exts):
        raise HTTPException(
            status_code=400,
            detail="Formato multimedia inválido. Solo se admiten fotos (PNG, JPG, WEBP) o videos cortos (MP4, WEBM)."
        )

    os.makedirs("uploads/banners", exist_ok=True)
    ext = os.path.splitext(filename)[1]
    is_video = ext in ('.mp4', '.webm')
    unique_filename = f"{'video' if is_video else 'banner'}_{uuid.uuid4().hex[:10]}{ext}"
    filepath = os.path.join("uploads", "banners", unique_filename)

    content = await file.read()
    with open(filepath, "wb") as f:
        f.write(content)

    banner_url = f"/uploads/banners/{unique_filename}"
    return {
        "banner_url": banner_url,
        "filename": file.filename,
        "media_type": "video" if is_video else "image"
    }

@router.post("/", response_model=schemas.EmpresaOut, status_code=201)
def create_empresa(
    payload: schemas.EmpresaCreate,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    current_user: models.Usuario = Depends(require_role(['superadmin', 'distribuidor']))
):
    # Validar primero que el correo del gerente no sea un Superadmin ni esté vinculado a otra empresa
    gerente_email_clean = None
    if payload.gerente_email:
        gerente_email_clean = payload.gerente_email.strip().lower()
        existing_user = db.query(models.Usuario).filter(models.Usuario.email == gerente_email_clean).first()
        if existing_user:
            if existing_user.rol == 'superadmin':
                raise HTTPException(
                    status_code=400,
                    detail=f"El correo '{gerente_email_clean}' pertenece a un Superadministrador Global (Copai Central). Por seguridad no puede asignarse como Gerente de una empresa."
                )
            emp_actual = existing_user.empresa.nombre if existing_user.empresa else "Copai Central"
            rol_label = "Gerente" if existing_user.rol == "admin" else "Operador"
            raise HTTPException(
                status_code=400,
                detail=f"El correo '{gerente_email_clean}' ya está vinculado a '{existing_user.nombre}' ({rol_label}) en la empresa '{emp_actual}'."
            )

    # Generate unique slug (respecting custom slug if specified)
    base_slug = slugify(payload.slug) if payload.slug else slugify(payload.nombre)
    slug = base_slug
    counter = 1
    while db.query(models.Empresa).filter(models.Empresa.slug == slug).first():
        slug = f"{base_slug}-{counter}"
        counter += 1

    plan_inicial = (payload.plan_servicio or "mensual").lower().strip()
    fecha_venc_inicial = calcular_fecha_vencimiento_inicial(plan_inicial, payload.fecha_vencimiento)

    nueva_empresa = models.Empresa(
        distribuidor_id=current_user.distribuidor_id if current_user.rol == 'distribuidor' else None,
        nombre=payload.nombre,
        slug=slug,
        documento=payload.documento,
        telefono=payload.telefono,
        logo_url=payload.logo_url,
        banner_url=payload.banner_url,
        slogan=payload.slogan,
        servicios=payload.servicios,
        color_primario=payload.color_primario or "#1E40AF",
        color_secundario=payload.color_secundario or "#FFFFFF",
        color_terciario=payload.color_terciario,
        limite_velocidad=payload.limite_velocidad or 90,
        plan_servicio=plan_inicial,
        fecha_vencimiento=fecha_venc_inicial,
        corte_automatico=True if payload.corte_automatico is None else payload.corte_automatico,
        activo=True
    )
    db.add(nueva_empresa)
    db.commit()
    db.refresh(nueva_empresa)

    # Aprovisionar automáticamente SSL HTTPS para el nuevo subdominio <slug>.industriascopai.com
    ensure_subdomain_ssl(nueva_empresa.slug, db)

    # Crear el usuario Gerente (rol='admin') vinculado a esta nueva empresa y enviar correo de bienvenida
    if gerente_email_clean:
        gerente_pass = payload.gerente_password or "Copai2026!"
        nuevo_gerente = models.Usuario(
            empresa_id=nueva_empresa.id,
            nombre=payload.gerente_nombre or f"Gerente {payload.nombre}",
            email=gerente_email_clean,
            rol='admin',
            password_hash=security.get_password_hash(gerente_pass),
            activo=True
        )
        db.add(nuevo_gerente)
        db.commit()
        print(f"[COPAI NOTIFICACIÓN] Creado usuario Gerente ({gerente_email_clean}) para la empresa '{payload.nombre}'. Enlace de bienvenida enviado por correo.", flush=True)

        background_tasks.add_task(
            send_welcome_email,
            to_email=gerente_email_clean,
            nombre=nuevo_gerente.nombre,
            password_temp=gerente_pass,
            entidad_o_placa=payload.nombre,
            tipo="empresa",
            empresa_slug=nueva_empresa.slug
        )

    sub_info = calcular_info_suscripcion(nueva_empresa)
    emp_dict = schemas.EmpresaOut.model_validate(nueva_empresa)
    emp_dict.total_vehiculos = 0
    emp_dict.total_dispositivos = 0
    emp_dict.total_usuarios = 1 if gerente_email_clean else 0
    emp_dict.plan_servicio = sub_info["plan_servicio"]
    emp_dict.fecha_vencimiento = sub_info["fecha_vencimiento"]
    emp_dict.corte_automatico = sub_info["corte_automatico"]
    emp_dict.dias_restantes = sub_info["dias_restantes"]
    emp_dict.estado_suscripcion = sub_info["estado_suscripcion"]

    manager.notify_sync(nueva_empresa.id, {
        "type": "empresa_updated",
        "action": "create",
        "empresa": {
            "id": nueva_empresa.id,
            "nombre": nueva_empresa.nombre,
            "slug": nueva_empresa.slug,
            "tipo": nueva_empresa.tipo,
            "logo_url": nueva_empresa.logo_url,
            "banner_url": nueva_empresa.banner_url,
            "color_primario": nueva_empresa.color_primario,
            "color_secundario": nueva_empresa.color_secundario,
            "color_terciario": nueva_empresa.color_terciario,
            "slogan": nueva_empresa.slogan,
            "limite_velocidad": nueva_empresa.limite_velocidad or 90,
            "activo": nueva_empresa.activo
        }
    })
    return emp_dict

@router.put("/{empresa_id}", response_model=schemas.EmpresaOut)
def update_empresa(
    empresa_id: int,
    payload: schemas.EmpresaUpdate,
    db: Session = Depends(get_db),
    current_user: models.Usuario = Depends(require_role(['superadmin', 'distribuidor', 'admin']))
):
    if not can_manage_empresa(db, current_user, empresa_id):
        raise HTTPException(status_code=403, detail="No tienes permisos para modificar esta empresa")

    emp = db.query(models.Empresa).filter(models.Empresa.id == empresa_id).first()
    if not emp:
        raise HTTPException(status_code=404, detail="Empresa no encontrada")

    if payload.nombre is not None:
        emp.nombre = payload.nombre
    if payload.slug is not None and current_user.rol == 'superadmin':
        clean_slug = slugify(payload.slug)
        existing = db.query(models.Empresa).filter(models.Empresa.slug == clean_slug, models.Empresa.id != emp.id).first()
        if not existing:
            emp.slug = clean_slug
    if payload.logo_url is not None:
        emp.logo_url = payload.logo_url
    if payload.banner_url is not None:
        emp.banner_url = payload.banner_url
    if payload.slogan is not None:
        emp.slogan = payload.slogan
    if payload.servicios is not None:
        emp.servicios = payload.servicios
    if payload.color_primario is not None:
        emp.color_primario = payload.color_primario
    if payload.color_secundario is not None:
        emp.color_secundario = payload.color_secundario
    if payload.color_terciario is not None:
        emp.color_terciario = payload.color_terciario
    if payload.limite_velocidad is not None:
        emp.limite_velocidad = payload.limite_velocidad
    if payload.documento is not None:
        emp.documento = payload.documento
    if payload.telefono is not None:
        emp.telefono = payload.telefono
    if current_user.rol in ('superadmin', 'distribuidor'):
        if payload.plan_servicio is not None:
            emp.plan_servicio = payload.plan_servicio.lower().strip()
            if emp.plan_servicio == "ilimitado":
                emp.fecha_vencimiento = None
        if payload.fecha_vencimiento is not None:
            emp.fecha_vencimiento = payload.fecha_vencimiento
        if payload.corte_automatico is not None:
            emp.corte_automatico = payload.corte_automatico
        if payload.activo is not None:
            emp.activo = payload.activo

    db.commit()
    db.refresh(emp)

    if not is_company_subscription_active(emp):
        manager.revoke_empresa_sync(emp.id)

    # Asegurar SSL HTTPS si el subdominio fue modificado o aún no tenía certificado
    ensure_subdomain_ssl(emp.slug, db)

    total_veh = db.query(models.Vehiculo).filter(models.Vehiculo.empresa_id == emp.id, models.Vehiculo.activo == True).count()
    total_disp = db.query(models.Dispositivo).filter(models.Dispositivo.empresa_id == emp.id, models.Dispositivo.activo == True).count()
    total_usr = db.query(models.Usuario).filter(models.Usuario.empresa_id == emp.id, models.Usuario.activo == True).count()

    sub_info = calcular_info_suscripcion(emp)
    emp_dict = schemas.EmpresaOut.model_validate(emp)
    emp_dict.total_vehiculos = total_veh
    emp_dict.total_dispositivos = total_disp
    emp_dict.total_usuarios = total_usr
    emp_dict.plan_servicio = sub_info["plan_servicio"]
    emp_dict.fecha_vencimiento = sub_info["fecha_vencimiento"]
    emp_dict.corte_automatico = sub_info["corte_automatico"]
    emp_dict.dias_restantes = sub_info["dias_restantes"]
    emp_dict.estado_suscripcion = sub_info["estado_suscripcion"]

    manager.notify_sync(emp.id, {
        "type": "empresa_updated",
        "action": "update",
        "empresa": {
            "id": emp.id,
            "nombre": emp.nombre,
            "slug": emp.slug,
            "tipo": emp.tipo,
            "logo_url": emp.logo_url,
            "banner_url": emp.banner_url,
            "color_primario": emp.color_primario,
            "color_secundario": emp.color_secundario,
            "color_terciario": emp.color_terciario,
            "slogan": emp.slogan,
            "limite_velocidad": emp.limite_velocidad or 90,
            "activo": emp.activo
        }
    })
    return emp_dict

@router.post("/{empresa_id}/suscripcion")
def gestionar_suscripcion_empresa(
    empresa_id: int,
    payload: schemas.SuscripcionAccionRequest,
    db: Session = Depends(get_db),
    current_user: models.Usuario = Depends(require_role(['superadmin', 'distribuidor']))
):
    """
    Permite al Superadmin o Distribuidor dueño renovar el tiempo de servicio (+1M, +3M, +6M, +1A, Ilimitado),
    fijar fecha exacta de vencimiento o suspender/reactivar el servicio de una Empresa o Cliente Particular
    en un solo clic sin borrar datos ni desvincular equipos GPS.
    """
    if not can_manage_empresa(db, current_user, empresa_id):
        raise HTTPException(status_code=403, detail="No tienes permisos para gestionar la suscripción de esta cuenta")
    emp = db.query(models.Empresa).filter(models.Empresa.id == empresa_id).first()
    if not emp:
        raise HTTPException(status_code=404, detail="Cuenta o empresa no encontrada")

    accion = (payload.accion or "renovar").lower().strip()
    plan = (payload.plan_servicio or emp.plan_servicio or "mensual").lower().strip()
    hoy = hoy_peru()

    if accion == "suspender":
        emp.activo = False
        mensaje = f"Servicio de '{emp.nombre}' puesto en pausa/suspendido."
    elif accion == "reactivar":
        emp.activo = True
        if emp.fecha_vencimiento and emp.fecha_vencimiento < hoy and emp.corte_automatico:
            dias = DIAS_POR_PLAN.get(plan, 30) or 30
            emp.fecha_vencimiento = hoy + timedelta(days=dias)
        mensaje = f"Servicio de '{emp.nombre}' reactivado inmediatamente."
    elif accion == "configurar":
        emp.plan_servicio = plan
        if plan == "ilimitado":
            emp.fecha_vencimiento = None
        elif payload.fecha_vencimiento is not None:
            emp.fecha_vencimiento = payload.fecha_vencimiento
        if payload.corte_automatico is not None:
            emp.corte_automatico = payload.corte_automatico
        emp.activo = True
        mensaje = f"Suscripción de '{emp.nombre}' actualizada."
    else:
        # accion == "renovar"
        emp.plan_servicio = plan
        if payload.corte_automatico is not None:
            emp.corte_automatico = payload.corte_automatico
        if plan == "ilimitado":
            emp.fecha_vencimiento = None
            emp.activo = True
            mensaje = f"Plan de '{emp.nombre}' configurado como Permanente / Ilimitado."
        elif payload.fecha_vencimiento is not None:
            emp.fecha_vencimiento = payload.fecha_vencimiento
            emp.activo = True
            mensaje = f"Suscripción de '{emp.nombre}' renovada hasta el {emp.fecha_vencimiento.strftime('%d/%m/%Y')}."
        else:
            dias = DIAS_POR_PLAN.get(plan, 30) or 30
            base = emp.fecha_vencimiento if (emp.fecha_vencimiento and emp.fecha_vencimiento > hoy) else hoy
            emp.fecha_vencimiento = base + timedelta(days=dias)
            emp.activo = True
            etiquetas = {"mensual": "1 Mes (+30 días)", "trimestral": "3 Meses (+90 días)", "semestral": "6 Meses (+180 días)", "anual": "1 Año (+365 días)"}
            mensaje = f"Suscripción de '{emp.nombre}' renovada por {etiquetas.get(plan, f'+{dias} días')} (Vence: {emp.fecha_vencimiento.strftime('%d/%m/%Y')})."

    db.commit()
    db.refresh(emp)

    if not is_company_subscription_active(emp):
        manager.revoke_empresa_sync(emp.id)

    sub_info = calcular_info_suscripcion(emp)
    manager.notify_sync(emp.id, {"type": "entity_updated", "entity": "empresas"})
    manager.notify_sync(emp.id, {"type": "entity_updated", "entity": "particulares"})

    return {
        "status": "ok",
        "id": emp.id,
        "nombre": emp.nombre,
        "activo": emp.activo,
        **sub_info,
        "message": mensaje
    }

@router.put("/{empresa_id}/limite-velocidad")
def set_limite_velocidad(
    empresa_id: int,
    payload: schemas.LimiteVelocidadUpdate,
    db: Session = Depends(get_db),
    current_user: models.Usuario = Depends(require_role(['superadmin', 'distribuidor', 'admin']))
):
    """Permite al Superadmin, Distribuidor dueño o Admin de la empresa configurar el límite de velocidad en km/h"""
    if not can_manage_empresa(db, current_user, empresa_id):
        raise HTTPException(status_code=403, detail="No tienes permisos para modificar el límite de esta empresa")

    emp = db.query(models.Empresa).filter(models.Empresa.id == empresa_id).first()
    if not emp:
        raise HTTPException(status_code=404, detail="Empresa no encontrada")

    if payload.limite_velocidad < 20 or payload.limite_velocidad > 160:
        raise HTTPException(status_code=400, detail="El límite de velocidad debe estar entre 20 y 160 km/h")

    emp.limite_velocidad = payload.limite_velocidad
    db.commit()
    db.refresh(emp)

    manager.notify_sync(emp.id, {
        "type": "empresa_updated",
        "action": "speed_limit",
        "empresa": {
            "id": emp.id,
            "nombre": emp.nombre,
            "slug": emp.slug,
            "tipo": emp.tipo,
            "logo_url": emp.logo_url,
            "banner_url": emp.banner_url,
            "color_primario": emp.color_primario,
            "color_secundario": emp.color_secundario,
            "color_terciario": emp.color_terciario,
            "slogan": emp.slogan,
            "limite_velocidad": emp.limite_velocidad,
            "activo": emp.activo
        }
    })

    return {
        "status": "ok",
        "empresa_id": emp.id,
        "limite_velocidad": emp.limite_velocidad,
        "message": f"Límite de velocidad actualizado a {emp.limite_velocidad} km/h para {emp.nombre}"
    }
