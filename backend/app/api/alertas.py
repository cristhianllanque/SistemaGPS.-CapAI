from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import or_
from sqlalchemy.orm import Session, joinedload
from typing import List, Optional
from datetime import datetime, timezone

from app.api.deps import get_db, get_current_user, get_allowed_empresa_ids, can_manage_empresa, get_allowed_vehiculo_ids, can_access_vehiculo
from app.db import models, schemas
from app.websockets.manager import manager

router = APIRouter()


@router.get("/", response_model=List[schemas.AlertaPanicoOut])
def get_alertas_pendientes(
    estado: Optional[str] = None,
    empresa_id: Optional[int] = None,
    db: Session = Depends(get_db), 
    current_user: models.Usuario = Depends(get_current_user),
    scope: Optional[str] = None,
    distribuidor_id: Optional[int] = None,
):
    query = db.query(models.AlertaPanico).options(
        joinedload(models.AlertaPanico.usuario_atendio)
    )

    allowed_ids = get_allowed_empresa_ids(db, current_user)
    if allowed_ids is not None:
        if not allowed_ids:
            return []
        if empresa_id:
            if empresa_id not in allowed_ids:
                return []
            target_eids = [empresa_id]
        else:
            target_eids = allowed_ids
        vehiculos_empresa = [v.id for v in db.query(models.Vehiculo.id).filter(
            models.Vehiculo.empresa_id.in_(target_eids)
        ).all()]
        if not vehiculos_empresa:
            return []
        query = query.filter(models.AlertaPanico.vehiculo_id.in_(vehiculos_empresa))
    else:
        # Superadmin: por defecto en alertas activas/emergencias SOLO atiende clientes directos CopAI
        # (las alertas de Socios Distribuidores las gestiona cada socio; se auditan con scope/distribuidor_id).
        veh_q = db.query(models.Vehiculo.id).join(models.Empresa, models.Vehiculo.empresa_id == models.Empresa.id)
        if empresa_id:
            veh_q = veh_q.filter(models.Vehiculo.empresa_id == empresa_id)
        elif distribuidor_id is not None:
            veh_q = veh_q.filter(models.Empresa.distribuidor_id == distribuidor_id)
        else:
            eff_scope = (scope or "copai").lower().strip()
            if eff_scope == "copai":
                veh_q = veh_q.filter(models.Empresa.distribuidor_id.is_(None))
            elif eff_scope == "distribuidores":
                veh_q = veh_q.filter(models.Empresa.distribuidor_id.isnot(None))
        vehiculos_empresa = [v[0] for v in veh_q.all()]
        if not vehiculos_empresa:
            return []
        query = query.filter(models.AlertaPanico.vehiculo_id.in_(vehiculos_empresa))
    
    allowed_vids = get_allowed_vehiculo_ids(db, current_user)
    if allowed_vids is not None:
        if not allowed_vids:
            return []
        query = query.filter(models.AlertaPanico.vehiculo_id.in_(list(allowed_vids)))

    if estado:
        query = query.filter(models.AlertaPanico.estado == estado)
    else:
        # Exceso de velocidad es solo aviso informativo (no requiere atención manual ni bloquea con modal)
        query = query.filter(
            models.AlertaPanico.estado == 'pendiente',
            models.AlertaPanico.tipo != 'exceso_velocidad',
        )

    # Aislamiento estricto por usuario para alertas privadas (Modo Resguardo / Jammer)
    query = query.filter(
        or_(
            models.AlertaPanico.usuario_objetivo_id.is_(None),
            models.AlertaPanico.usuario_objetivo_id == current_user.id,
        )
    )

    alertas = query.order_by(models.AlertaPanico.fecha_hora.desc()).all()

    result = []
    for a in alertas:
        data = schemas.AlertaPanicoOut.model_validate(a)
        if a.usuario_atendio:
            data.usuario_atendio_nombre = a.usuario_atendio.nombre
            
        vehiculo = db.query(models.Vehiculo).options(
            joinedload(models.Vehiculo.conductor),
            joinedload(models.Vehiculo.empresa).joinedload(models.Empresa.distribuidor),
        ).filter(models.Vehiculo.id == a.vehiculo_id).first()
        if vehiculo:
            data.placa = vehiculo.placa
            if vehiculo.conductor:
                data.conductor_nombre = vehiculo.conductor.nombre
            if vehiculo.empresa:
                data.empresa_nombre = vehiculo.empresa.nombre
                data.distribuidor_id = vehiculo.empresa.distribuidor_id
                if vehiculo.empresa.distribuidor:
                    data.distribuidor_nombre = vehiculo.empresa.distribuidor.nombre
        result.append(data)
    return result


@router.get("/resguardo-encendidos")
def get_resguardo_encendidos_pendientes(
    db: Session = Depends(get_db),
    current_user: models.Usuario = Depends(get_current_user),
):
    """
    Retorna los avisos pendientes de encendido en Modo Resguardo ('¿Fuiste tú?')
    EXCLUSIVAMENTE para el usuario autenticado actual. Garantiza que, incluso si el celular
    estuvo bloqueado o sin WebSocket al encenderse el vehículo, al abrir la app aparezca el aviso.
    """
    rows = (
        db.query(models.UsuarioResguardo, models.Vehiculo)
        .join(models.Vehiculo, models.UsuarioResguardo.vehiculo_id == models.Vehiculo.id)
        .filter(
            models.UsuarioResguardo.usuario_id == current_user.id,
            models.UsuarioResguardo.activo == True,
            models.UsuarioResguardo.encendido_pendiente_at.isnot(None),
            models.Vehiculo.activo == True,
        )
        .order_by(models.UsuarioResguardo.encendido_pendiente_at.desc())
        .all()
    )
    items = []
    for ur, veh in rows:
        has_pending_unauth = (
            db.query(models.AlertaPanico.id)
            .filter(
                models.AlertaPanico.vehiculo_id == veh.id,
                models.AlertaPanico.usuario_objetivo_id == current_user.id,
                models.AlertaPanico.tipo == "encendido_no_autorizado",
                models.AlertaPanico.estado == "pendiente",
            )
            .first()
            is not None
        )
        if has_pending_unauth:
            continue
        items.append(
            {
                "vehiculo_id": veh.id,
                "placa": veh.placa,
                "fecha_hora": (ur.encendido_pendiente_at.isoformat() + "Z") if ur.encendido_pendiente_at else None,
            }
        )
    return items


@router.get("/historial", response_model=List[schemas.AlertaPanicoOut])
def get_alertas_historial(
    empresa_id: Optional[int] = None,
    db: Session = Depends(get_db), 
    current_user: models.Usuario = Depends(get_current_user),
    scope: Optional[str] = None,
    distribuidor_id: Optional[int] = None,
):
    query = db.query(models.AlertaPanico).options(
        joinedload(models.AlertaPanico.usuario_atendio)
    )

    allowed_ids = get_allowed_empresa_ids(db, current_user)
    if allowed_ids is not None:
        if not allowed_ids:
            return []
        if empresa_id:
            if empresa_id not in allowed_ids:
                return []
            target_eids = [empresa_id]
        else:
            target_eids = allowed_ids
        vehiculos_empresa = [v.id for v in db.query(models.Vehiculo.id).filter(
            models.Vehiculo.empresa_id.in_(target_eids)
        ).all()]
        if not vehiculos_empresa:
            return []
        query = query.filter(models.AlertaPanico.vehiculo_id.in_(vehiculos_empresa))
    else:
        veh_q = db.query(models.Vehiculo.id).join(models.Empresa, models.Vehiculo.empresa_id == models.Empresa.id)
        if empresa_id:
            veh_q = veh_q.filter(models.Vehiculo.empresa_id == empresa_id)
        elif distribuidor_id is not None:
            veh_q = veh_q.filter(models.Empresa.distribuidor_id == distribuidor_id)
        elif scope:
            eff_scope = scope.lower().strip()
            if eff_scope == "copai":
                veh_q = veh_q.filter(models.Empresa.distribuidor_id.is_(None))
            elif eff_scope == "distribuidores":
                veh_q = veh_q.filter(models.Empresa.distribuidor_id.isnot(None))
        vehiculos_empresa = [v[0] for v in veh_q.all()]
        if not vehiculos_empresa:
            return []
        query = query.filter(models.AlertaPanico.vehiculo_id.in_(vehiculos_empresa))

    allowed_vids = get_allowed_vehiculo_ids(db, current_user)
    if allowed_vids is not None:
        if not allowed_vids:
            return []
        query = query.filter(models.AlertaPanico.vehiculo_id.in_(list(allowed_vids)))

    # Aislamiento estricto por usuario para alertas privadas (Modo Resguardo / Jammer)
    query = query.filter(
        or_(
            models.AlertaPanico.usuario_objetivo_id.is_(None),
            models.AlertaPanico.usuario_objetivo_id == current_user.id,
        )
    )

    alertas = query.order_by(models.AlertaPanico.fecha_hora.desc()).limit(100).all()

    result = []
    for a in alertas:
        data = schemas.AlertaPanicoOut.model_validate(a)
        if a.usuario_atendio:
            data.usuario_atendio_nombre = a.usuario_atendio.nombre
            
        vehiculo = db.query(models.Vehiculo).options(
            joinedload(models.Vehiculo.conductor),
            joinedload(models.Vehiculo.empresa).joinedload(models.Empresa.distribuidor),
        ).filter(models.Vehiculo.id == a.vehiculo_id).first()
        if vehiculo:
            data.placa = vehiculo.placa
            if vehiculo.conductor:
                data.conductor_nombre = vehiculo.conductor.nombre
            if vehiculo.empresa:
                data.empresa_nombre = vehiculo.empresa.nombre
                data.distribuidor_id = vehiculo.empresa.distribuidor_id
                if vehiculo.empresa.distribuidor:
                    data.distribuidor_nombre = vehiculo.empresa.distribuidor.nombre
        result.append(data)
    return result


@router.put("/{alerta_id}/atender")
def atender_alerta(
    alerta_id: int, 
    payload: schemas.AlertaAtender,
    db: Session = Depends(get_db), 
    current_user: models.Usuario = Depends(get_current_user)
):
    alerta = db.query(models.AlertaPanico).filter(models.AlertaPanico.id == alerta_id).first()
    if not alerta:
        raise HTTPException(status_code=404, detail="Alerta no encontrada")

    vehiculo = db.query(models.Vehiculo).filter(models.Vehiculo.id == alerta.vehiculo_id).first()
    if not vehiculo or not can_access_vehiculo(db, current_user, vehiculo):
        raise HTTPException(status_code=403, detail="No tienes permisos sobre esta alerta")
    if alerta.usuario_objetivo_id is not None and alerta.usuario_objetivo_id != current_user.id:
        raise HTTPException(status_code=403, detail="Esta alerta privada pertenece a otro usuario")

    already_resolved = alerta.estado != 'pendiente'
    resolved_ids = [alerta.id]

    if not already_resolved:
        prev_obs = alerta.observaciones_atencion or ""
        new_obs = (payload.observaciones_atencion or "").strip() or "Alerta verificada y atendida"
        if "Energía restablecida" in prev_obs and "Energía restablecida" not in new_obs:
            restored_part = [p.strip() for p in prev_obs.split("|") if "Energía restablecida" in p]
            if restored_part:
                new_obs = f"{new_obs} | {restored_part[-1]}"

        alerta.estado = payload.estado
        alerta.observaciones_atencion = new_obs
        alerta.usuario_atendio_id = current_user.id
        alerta.fecha_atencion = datetime.utcnow()

        # Cerrar también cualquier duplicado pendiente antiguo del mismo tipo en este vehículo
        # (manteniendo el mismo usuario_objetivo_id para nunca cerrar alertas privadas de otro usuario)
        older_dupes_q = db.query(models.AlertaPanico).filter(
            models.AlertaPanico.vehiculo_id == vehiculo.id,
            models.AlertaPanico.tipo == alerta.tipo,
            models.AlertaPanico.estado == 'pendiente',
            models.AlertaPanico.id != alerta.id,
        )
        if alerta.usuario_objetivo_id is not None:
            older_dupes_q = older_dupes_q.filter(models.AlertaPanico.usuario_objetivo_id == alerta.usuario_objetivo_id)
        else:
            older_dupes_q = older_dupes_q.filter(models.AlertaPanico.usuario_objetivo_id.is_(None))
        older_dupes = older_dupes_q.all()
        for dup in older_dupes:
            dup.estado = payload.estado
            dup.observaciones_atencion = new_obs
            dup.usuario_atendio_id = current_user.id
            dup.fecha_atencion = alerta.fecha_atencion
            resolved_ids.append(dup.id)

        db.commit()

    has_pending_sab = db.query(models.AlertaPanico.id).filter(
        models.AlertaPanico.vehiculo_id == vehiculo.id,
        models.AlertaPanico.estado == 'pendiente',
        models.AlertaPanico.tipo == 'sabotaje'
    ).first() is not None
    has_pending_panic = db.query(models.AlertaPanico.id).filter(
        models.AlertaPanico.vehiculo_id == vehiculo.id,
        models.AlertaPanico.estado == 'pendiente',
        models.AlertaPanico.tipo == 'panico'
    ).first() is not None

    # Sincronizar el caché en vivo de telemetría del servidor para que Mis Vehículos y Mapa reflejen el cierre de inmediato
    try:
        from app.services.tcp_listener import LATEST_LIVE_TELEMETRY
        for (vid, _did), live_entry in list(LATEST_LIVE_TELEMETRY.items()):
            if int(vid) == int(vehiculo.id) and isinstance(live_entry, dict):
                live_entry["sabotaje"] = has_pending_sab
                live_entry["boton_panico"] = has_pending_panic
    except Exception:
        pass

    fecha_atencion_dt = alerta.fecha_atencion or datetime.utcnow()
    atendio_nombre = (alerta.usuario_atendio.nombre if alerta.usuario_atendio else None) or current_user.nombre
    resolved_payload = {
        "type": "alert_resolved",
        "alerta_id": alerta.id,
        "resolved_ids": resolved_ids,
        "vehiculo_id": vehiculo.id,
        "alerta_tipo": alerta.tipo,
        "estado": alerta.estado,
        "observaciones_atencion": alerta.observaciones_atencion,
        "usuario_atendio_nombre": atendio_nombre,
        "fecha_atencion": fecha_atencion_dt.replace(tzinfo=timezone.utc).isoformat().replace("+00:00", "Z"),
        "has_pending_sabotaje": has_pending_sab,
        "has_pending_panico": has_pending_panic
    }
    if alerta.usuario_objetivo_id is not None:
        manager.notify_user_sync(alerta.usuario_objetivo_id, resolved_payload)
    else:
        manager.notify_sync(vehiculo.empresa_id, resolved_payload)

    return {
        "status": "ok",
        "already_resolved": already_resolved,
        "message": "Esta alerta ya fue atendida" if already_resolved else "Alerta actualizada exitosamente",
    }
