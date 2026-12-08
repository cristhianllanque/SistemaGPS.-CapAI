from typing import Optional
from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.api.deps import get_db, get_current_user, get_allowed_empresa_ids
from app.db import models, schemas

router = APIRouter()


@router.get("/stats", response_model=schemas.DashboardStats)
def get_dashboard_stats(
    empresa_id: Optional[int] = Query(None),
    db: Session = Depends(get_db),
    current_user: models.Usuario = Depends(get_current_user)
):
    disp_query = db.query(models.Dispositivo).filter(models.Dispositivo.activo == True)
    veh_query = db.query(models.Vehiculo).filter(models.Vehiculo.activo == True)
    cond_query = db.query(models.Conductor).filter(models.Conductor.activo == True)

    allowed_ids = get_allowed_empresa_ids(db, current_user)
    scoped_eids = None

    if current_user.rol == 'distribuidor':
        disp_query = disp_query.filter(models.Dispositivo.distribuidor_id == current_user.distribuidor_id)
        if empresa_id is not None:
            scoped_eids = [empresa_id] if (allowed_ids and empresa_id in allowed_ids) else []
            disp_query = disp_query.filter(models.Dispositivo.empresa_id == empresa_id) if scoped_eids else disp_query.filter(models.Dispositivo.id == -1)
        else:
            scoped_eids = allowed_ids or []
    elif allowed_ids is None:
        # Superadmin
        if empresa_id is not None:
            scoped_eids = [empresa_id]
            disp_query = disp_query.filter(models.Dispositivo.empresa_id == empresa_id)
    else:
        scoped_eids = allowed_ids
        if scoped_eids:
            disp_query = disp_query.filter(models.Dispositivo.empresa_id.in_(scoped_eids))
        else:
            disp_query = disp_query.filter(models.Dispositivo.id == -1)

    if scoped_eids is not None:
        if scoped_eids:
            veh_query = veh_query.filter(models.Vehiculo.empresa_id.in_(scoped_eids))
            cond_query = cond_query.filter(models.Conductor.empresa_id.in_(scoped_eids))
        else:
            veh_query = veh_query.filter(models.Vehiculo.id == -1)
            cond_query = cond_query.filter(models.Conductor.id == -1)

    total_dispositivos = disp_query.count()
    dispositivos_disponibles = disp_query.filter(models.Dispositivo.estado == 'disponible').count()
    dispositivos_asignados = disp_query.filter(models.Dispositivo.estado.in_(['instalado', 'asignado'])).count()

    total_vehiculos = veh_query.count()
    vehiculos_activos = veh_query.filter(models.Vehiculo.estado == 'activo').count()
    vehiculos_sin_dispositivo = veh_query.filter(models.Vehiculo.dispositivo_id.is_(None)).count()

    total_conductores = cond_query.count()

    alerta_query = db.query(models.AlertaPanico).filter(
        models.AlertaPanico.estado == 'pendiente',
        models.AlertaPanico.tipo != 'exceso_velocidad',
    )
    if scoped_eids is not None:
        vehiculo_ids = [v.id for v in veh_query.all()]
        if vehiculo_ids:
            alerta_query = alerta_query.filter(models.AlertaPanico.vehiculo_id.in_(vehiculo_ids))
        else:
            alerta_query = alerta_query.filter(models.AlertaPanico.id == -1)
    
    alertas_pendientes = alerta_query.count()

    return schemas.DashboardStats(
        total_dispositivos=total_dispositivos,
        dispositivos_disponibles=dispositivos_disponibles,
        dispositivos_asignados=dispositivos_asignados,
        total_vehiculos=total_vehiculos,
        vehiculos_activos=vehiculos_activos,
        vehiculos_sin_dispositivo=vehiculos_sin_dispositivo,
        total_conductores=total_conductores,
        alertas_pendientes=alertas_pendientes
    )
