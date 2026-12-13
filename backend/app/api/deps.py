from typing import Generator, Optional
from datetime import datetime, timedelta, timezone
from fastapi import Depends, HTTPException, status
from fastapi.security import OAuth2PasswordBearer
from jose import jwt, JWTError
from sqlalchemy.orm import Session
from app.db.database import SessionLocal
from app.core.config import settings
from app.db import models

oauth2_scheme = OAuth2PasswordBearer(tokenUrl="/api/auth/login")

def get_db() -> Generator:
    try:
        db = SessionLocal()
        yield db
    finally:
        db.close()

def is_distributor_subscription_active(dist: Optional[models.Distribuidor]) -> bool:
    if dist is None or not dist.activo:
        return False
    plan = (getattr(dist, "plan_servicio", None) or "mensual").lower().strip()
    corte_auto = getattr(dist, "corte_automatico", True)
    if corte_auto is None:
        corte_auto = True
    fecha_venc = getattr(dist, "fecha_vencimiento", None)
    if corte_auto and plan != "ilimitado" and fecha_venc is not None:
        hoy = datetime.now(timezone(timedelta(hours=-5))).date()
        if hoy > fecha_venc:
            return False
    return True


def is_company_subscription_active(empresa: Optional[models.Empresa]) -> bool:
    if empresa is None or not empresa.activo:
        return False
    if empresa.distribuidor_id is not None and empresa.distribuidor is not None:
        if not is_distributor_subscription_active(empresa.distribuidor):
            return False
    plan = (getattr(empresa, "plan_servicio", None) or "mensual").lower().strip()
    corte_auto = getattr(empresa, "corte_automatico", True)
    if corte_auto is None:
        corte_auto = True
    fecha_venc = getattr(empresa, "fecha_vencimiento", None)
    if corte_auto and plan != "ilimitado" and fecha_venc is not None:
        hoy = datetime.now(timezone(timedelta(hours=-5))).date()
        if hoy > fecha_venc:
            return False
    return True


def is_user_access_allowed(user: Optional[models.Usuario]) -> bool:
    if user is None or not user.activo:
        return False
    if user.rol == "superadmin":
        return True
    if user.rol == "distribuidor":
        return is_distributor_subscription_active(user.distribuidor)
    if user.empresa is None or not is_company_subscription_active(user.empresa):
        return False
    return True


def get_allowed_empresa_ids(db: Session, current_user: models.Usuario) -> Optional[list[int]]:
    """
    Fuente única de verdad para aislamiento Multi-Tenant & SaaS Distribuidores:
      - superadmin -> None (acceso global a todas las empresas)
      - distribuidor -> lista de IDs de empresas/particulares que pertenecen a SU distribuidor_id
      - admin / operador -> [current_user.empresa_id]
    """
    if current_user.rol == "superadmin":
        return None
    if current_user.rol == "distribuidor":
        if not current_user.distribuidor_id:
            return []
        rows = (
            db.query(models.Empresa.id)
            .filter(models.Empresa.distribuidor_id == current_user.distribuidor_id)
            .all()
        )
        return [r[0] for r in rows]
    return [current_user.empresa_id] if current_user.empresa_id is not None else []


def can_manage_empresa(db: Session, current_user: models.Usuario, empresa_id: Optional[int]) -> bool:
    if current_user.rol == "superadmin":
        return True
    if empresa_id is None:
        return False
    if current_user.rol == "distribuidor":
        if not current_user.distribuidor_id:
            return False
        emp = db.query(models.Empresa.distribuidor_id).filter(models.Empresa.id == int(empresa_id)).first()
        return bool(emp and emp[0] == current_user.distribuidor_id)
    return current_user.empresa_id is not None and int(current_user.empresa_id) == int(empresa_id)


def get_allowed_vehiculo_ids(db: Session, current_user: models.Usuario) -> Optional[set[int]]:
    """
    Control de acceso a nivel de vehículo para el rol 'propietario' (dueño individual dentro de una empresa):
      - superadmin / distribuidor / admin / operador -> None (ven toda su empresa/alcance sin filtro individual)
      - propietario -> conjunto de IDs de vehículos específicamente asignados en usuario_vehiculos
    """
    if current_user.rol != "propietario":
        return None
    rows = (
        db.query(models.UsuarioVehiculo.vehiculo_id)
        .filter(models.UsuarioVehiculo.usuario_id == current_user.id)
        .all()
    )
    return {int(r[0]) for r in rows}


def can_access_vehiculo(db: Session, current_user: models.Usuario, vehiculo: Optional[models.Vehiculo]) -> bool:
    if vehiculo is None or not can_manage_empresa(db, current_user, vehiculo.empresa_id):
        return False
    if current_user.rol == "propietario":
        allowed_vids = get_allowed_vehiculo_ids(db, current_user) or set()
        return int(vehiculo.id) in allowed_vids
    return True

def get_current_user(db: Session = Depends(get_db), token: str = Depends(oauth2_scheme)):
    credentials_exception = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Could not validate credentials",
        headers={"WWW-Authenticate": "Bearer"},
    )
    try:
        payload = jwt.decode(
            token,
            settings.SECRET_KEY,
            algorithms=[settings.ALGORITHM],
            options={"verify_exp": False},
        )
        if payload.get("type") == "password_reset":
            raise credentials_exception
        email: str = payload.get("sub")
        user_id = payload.get("user_id")
        if email is None and user_id is None:
            raise credentials_exception
    except JWTError:
        raise credentials_exception
    user = None
    if email:
        user = db.query(models.Usuario).filter(models.Usuario.email == email).first()
    if user is None and user_id is not None:
        user = db.query(models.Usuario).filter(models.Usuario.id == int(user_id)).first()
    if user is None or not user.activo:
        raise credentials_exception

    # Verificar que la cuenta del distribuidor o de la empresa no esté suspendida ni vencida
    if user.rol == "distribuidor":
        if user.distribuidor is None or not user.distribuidor.activo:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="SERVICIO_SUSPENDIDO: Tu cuenta de Distribuidor se encuentra suspendida temporalmente. Comunícate con Industrias CopAI."
            )
        if not is_distributor_subscription_active(user.distribuidor):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="SERVICIO_VENCIDO: Tu licencia de Distribuidor ha vencido. Comunícate con Industrias CopAI para renovarla."
            )
    elif user.rol != "superadmin":
        if user.empresa is None or not user.empresa.activo:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="SERVICIO_SUSPENDIDO: El servicio GPS de tu cuenta se encuentra en pausa por renovación."
            )
        if not is_company_subscription_active(user.empresa):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="SERVICIO_VENCIDO: Tu suscripción GPS ha vencido. Comunícate con soporte para renovarla."
            )

    return user

def require_role(allowed_roles: list[str]):
    def role_checker(current_user: models.Usuario = Depends(get_current_user)):
        if current_user.rol not in allowed_roles:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="No tienes los permisos necesarios para realizar esta acción"
            )
        return current_user
    return role_checker
