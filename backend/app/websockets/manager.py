from fastapi import WebSocket
from typing import Dict, List, Set, Optional
import asyncio
import logging

logger = logging.getLogger(__name__)

class ConnectionManager:
    def __init__(self):
        # empresa_id -> lista de conexiones activas para esa empresa específica
        self.active_connections: Dict[int, List[WebSocket]] = {}
        # distribuidor_id -> conexiones activas de un Distribuidor SaaS (solo recibe eventos de SUS clientes)
        self.distribuidor_connections: Dict[int, Set[WebSocket]] = {}
        # Conexiones exclusivas de Superadmin (pueden ver eventos de toda la plataforma)
        self.superadmin_connections: Set[WebSocket] = set()
        # Mapeo de cada conexión WebSocket a su usuario, empresa, rol, distribuidor y vehículos permitidos
        self.connection_users: Dict[WebSocket, Optional[int]] = {}
        self.connection_empresas: Dict[WebSocket, int] = {}
        self.connection_distribuidores: Dict[WebSocket, Optional[int]] = {}
        self.connection_roles: Dict[WebSocket, str] = {}
        self.connection_vehiculo_ids: Dict[WebSocket, Optional[Set[int]]] = {}
        self.loop: Optional[asyncio.AbstractEventLoop] = None

    def set_loop(self, loop: asyncio.AbstractEventLoop):
        self.loop = loop

    async def connect(
        self,
        websocket: WebSocket,
        empresa_id: int,
        is_superadmin: bool = False,
        user_id: Optional[int] = None,
        distribuidor_id: Optional[int] = None,
        user_rol: str = "operador",
        allowed_vehiculo_ids: Optional[Set[int]] = None,
    ):
        if self.loop is None:
            try:
                self.loop = asyncio.get_running_loop()
            except RuntimeError:
                pass
        await websocket.accept()
        self.connection_users[websocket] = user_id
        self.connection_empresas[websocket] = empresa_id
        self.connection_distribuidores[websocket] = distribuidor_id
        self.connection_roles[websocket] = "superadmin" if is_superadmin else (user_rol or "operador")
        self.connection_vehiculo_ids[websocket] = set(allowed_vehiculo_ids) if allowed_vehiculo_ids is not None else None
        if is_superadmin:
            self.superadmin_connections.add(websocket)
        elif distribuidor_id is not None:
            self.distribuidor_connections.setdefault(int(distribuidor_id), set()).add(websocket)
        else:
            if empresa_id not in self.active_connections:
                self.active_connections[empresa_id] = []
            self.active_connections[empresa_id].append(websocket)

    def disconnect(self, websocket: WebSocket, empresa_id: int = 0):
        self.superadmin_connections.discard(websocket)
        tracked_emp = self.connection_empresas.pop(websocket, empresa_id)
        tracked_dist = self.connection_distribuidores.pop(websocket, None)
        self.connection_users.pop(websocket, None)
        self.connection_roles.pop(websocket, None)
        self.connection_vehiculo_ids.pop(websocket, None)
        if tracked_dist is not None and tracked_dist in self.distribuidor_connections:
            self.distribuidor_connections[tracked_dist].discard(websocket)
            if not self.distribuidor_connections[tracked_dist]:
                del self.distribuidor_connections[tracked_dist]
        for emp_key in {empresa_id, tracked_emp}:
            if emp_key in self.active_connections:
                if websocket in self.active_connections[emp_key]:
                    self.active_connections[emp_key].remove(websocket)
                if not self.active_connections[emp_key]:
                    del self.active_connections[emp_key]

    async def close_user_connections(self, user_id: int):
        """Cierra de inmediato todas las conexiones WebSocket abiertas de un usuario dado de baja o reasignado."""
        targets = [ws for ws, uid in list(self.connection_users.items()) if uid == user_id]
        for ws in targets:
            emp_id = self.connection_empresas.get(ws, 0)
            self.disconnect(ws, emp_id)
            try:
                await ws.close(code=1008)
            except Exception:
                pass

    async def close_empresa_connections(self, empresa_id: int):
        """Cierra de inmediato todas las conexiones WebSocket abiertas de una empresa suspendida o dada de baja."""
        targets = list(self.active_connections.get(empresa_id, []))
        for ws in targets:
            self.disconnect(ws, empresa_id)
            try:
                await ws.close(code=1008)
            except Exception:
                pass

    def _schedule_coro(self, coro):
        if not self.loop or self.loop.is_closed():
            coro.close()
            return
        try:
            running_loop = None
            try:
                running_loop = asyncio.get_running_loop()
            except RuntimeError:
                running_loop = None

            if running_loop is self.loop:
                self.loop.create_task(coro)
            else:
                asyncio.run_coroutine_threadsafe(coro, self.loop)
        except Exception as exc:
            try:
                coro.close()
            except Exception:
                pass
            logger.warning(f"No se pudo ejecutar tarea WS en vivo: {exc}")

    def revoke_user_sync(self, user_id: int):
        self._schedule_coro(self.close_user_connections(user_id))

    def revoke_empresa_sync(self, empresa_id: int):
        self._schedule_coro(self.close_empresa_connections(empresa_id))

    async def close_distribuidor_connections(self, distribuidor_id: int):
        """Cierra de inmediato todas las conexiones WebSocket de un distribuidor suspendido."""
        targets = list(self.distribuidor_connections.get(int(distribuidor_id), set()))
        for ws in targets:
            self.disconnect(ws, self.connection_empresas.get(ws, 0))
            try:
                await ws.close(code=1008)
            except Exception:
                pass

    def revoke_distribuidor_sync(self, distribuidor_id: int):
        self._schedule_coro(self.close_distribuidor_connections(distribuidor_id))

    def _resolve_empresa_distribuidor_id(self, empresa_id: Optional[int]) -> Optional[int]:
        if empresa_id is None or not self.distribuidor_connections:
            return None
        try:
            from app.db.database import SessionLocal
            from app.db import models
            with SessionLocal() as db:
                row = db.query(models.Empresa.distribuidor_id).filter(models.Empresa.id == int(empresa_id)).first()
                return int(row[0]) if (row and row[0] is not None) else None
        except Exception:
            return None

    async def broadcast_flota(self, empresa_id: Optional[int], message: dict):
        """
        Envía telemetría, alertas o sincronizaciones en vivo EXCLUSIVAMENTE a:
        1. Los operadores y administradores de la empresa involucrada (empresa_id).
        2. El Distribuidor SaaS dueño de esa empresa (si pertenece a un distribuidor).
        3. Los Superadministradores de Copai.
        NINGUNA OTRA EMPRESA, CLIENTE PARTICULAR NI OTRO DISTRIBUIDOR RECIBE ESTE MENSAJE.
        """
        payload = dict(message)
        payload["empresa_id"] = empresa_id
        destinatarios = set()

        # 1. Conexiones de la empresa dueña (con aislamiento estricto por vehículo para rol 'propietario')
        msg_vid = payload.get("vehiculo_id")
        if empresa_id is not None and empresa_id in self.active_connections:
            for ws in self.active_connections[empresa_id]:
                if self.connection_roles.get(ws) == "propietario":
                    allowed_vids = self.connection_vehiculo_ids.get(ws) or set()
                    if msg_vid is None or int(msg_vid) not in allowed_vids:
                        continue
                destinatarios.add(ws)

        # 2. Conexiones del Distribuidor dueño de esa empresa (o si viene distribuidor_id explícito en message)
        target_dist_id = payload.get("distribuidor_id")
        if target_dist_id is None and empresa_id is not None:
            target_dist_id = self._resolve_empresa_distribuidor_id(empresa_id)
        if target_dist_id is not None:
            payload["distribuidor_id"] = int(target_dist_id)
            for ws in self.distribuidor_connections.get(int(target_dist_id), set()):
                destinatarios.add(ws)

        # 3. Conexiones de Superadmin:
        #    - Para clientes directos CopAI (`target_dist_id is None`): recibe TODO (telemetría + alertas en vivo).
        #    - Para carteras de Socios Distribuidores (`target_dist_id is not None`): recibe telemetría y sincronización
        #      de mapa/tablas para supervisión silenciosa, pero JAMÁS alertas/sirenas/notificaciones operativas.
        alert_only_types = {
            "alerta_panico",
            "panic_alert",
            "sabotage_alert",
            "crash_alert",
            "speed_alert",
            "resguardo_alert",
            "resguardo_ignition_notice",
            "owner_activity_notice",
        }
        suppress_sa_alert = target_dist_id is not None and payload.get("type") in alert_only_types
        if not suppress_sa_alert:
            for ws in self.superadmin_connections:
                destinatarios.add(ws)

        dead_connections = []
        for connection in destinatarios:
            try:
                await connection.send_json(payload)
            except Exception:
                dead_connections.append(connection)

        for dead_conn in dead_connections:
            self.disconnect(dead_conn, empresa_id or 0)

    def notify_sync(self, empresa_id: Optional[int], message: dict):
        """
        Puente seguro entre endpoints síncronos (hilos FastAPI) y el event loop asíncrono
        para emitir actualizaciones en tiempo real sin bloquear transacciones HTTP.
        """
        if not self.loop or self.loop.is_closed():
            return
        try:
            running_loop = None
            try:
                running_loop = asyncio.get_running_loop()
            except RuntimeError:
                running_loop = None

            if running_loop is self.loop:
                self.loop.create_task(self.broadcast_flota(empresa_id, message))
            else:
                asyncio.run_coroutine_threadsafe(self.broadcast_flota(empresa_id, message), self.loop)
        except Exception as exc:
            logger.warning(f"No se pudo emitir evento WS en vivo: {exc}")

    async def broadcast_to_user(self, user_id: int, message: dict):
        """Envía un mensaje WebSocket EXCLUSIVAMENTE a las sesiones activas de un usuario específico (aislamiento total)."""
        targets = [ws for ws, uid in list(self.connection_users.items()) if uid is not None and int(uid) == int(user_id)]
        dead = []
        for ws in targets:
            try:
                payload = dict(message)
                payload["target_user_id"] = int(user_id)
                if "empresa_id" not in payload or payload["empresa_id"] is None:
                    ws_emp = self.connection_empresas.get(ws)
                    if ws_emp:
                        payload["empresa_id"] = ws_emp
                await ws.send_json(payload)
            except Exception:
                dead.append(ws)
        for ws in dead:
            self.disconnect(ws, self.connection_empresas.get(ws, 0))

    def notify_user_sync(self, user_id: int, message: dict):
        """Puente síncrono para enviar un evento WebSocket únicamente a un usuario individual."""
        self._schedule_coro(self.broadcast_to_user(user_id, message))

    async def broadcast_to_roles(
        self,
        empresa_id: Optional[int],
        roles: Set[str],
        message: dict,
        include_superadmin: bool = False,
        exclude_user_id: Optional[int] = None,
    ):
        """
        Envía un aviso WebSocket únicamente a los roles indicados dentro de una empresa
        (ej. Gerente 'admin' y Operadores 'operador', opcionalmente Superadmin),
        jamás a otros propietarios individuales.
        """
        payload = dict(message)
        payload["empresa_id"] = empresa_id
        target_dist_id = self._resolve_empresa_distribuidor_id(empresa_id)
        if target_dist_id is not None:
            payload["distribuidor_id"] = int(target_dist_id)
        destinatarios = set()
        if empresa_id is not None and empresa_id in self.active_connections:
            for ws in self.active_connections[empresa_id]:
                if self.connection_roles.get(ws) in roles:
                    ws_uid = self.connection_users.get(ws)
                    if exclude_user_id is not None and ws_uid is not None and int(ws_uid) == int(exclude_user_id):
                        continue
                    destinatarios.add(ws)
        if include_superadmin:
            if target_dist_id is not None:
                # Empresa perteneciente a un Socio Distribuidor -> notificar al Socio Distribuidor, JAMÁS al Superadmin
                for ws in self.distribuidor_connections.get(int(target_dist_id), set()):
                    ws_uid = self.connection_users.get(ws)
                    if exclude_user_id is not None and ws_uid is not None and int(ws_uid) == int(exclude_user_id):
                        continue
                    destinatarios.add(ws)
            else:
                for ws in self.superadmin_connections:
                    ws_uid = self.connection_users.get(ws)
                    if exclude_user_id is not None and ws_uid is not None and int(ws_uid) == int(exclude_user_id):
                        continue
                    destinatarios.add(ws)
        dead = []
        for ws in destinatarios:
            try:
                await ws.send_json(payload)
            except Exception:
                dead.append(ws)
        for ws in dead:
            self.disconnect(ws, empresa_id or 0)

    def notify_roles_sync(
        self,
        empresa_id: Optional[int],
        roles: Set[str],
        message: dict,
        include_superadmin: bool = False,
        exclude_user_id: Optional[int] = None,
    ):
        self._schedule_coro(
            self.broadcast_to_roles(
                empresa_id,
                roles,
                message,
                include_superadmin=include_superadmin,
                exclude_user_id=exclude_user_id,
            )
        )

    async def broadcast_to_empresa(self, empresa_id: int, message: dict):
        await self.broadcast_flota(empresa_id, message)

    async def broadcast_all(self, message: dict):
        """Solo para mensajes administrativos globales del sistema"""
        if not self.active_connections:
            await self.broadcast_flota(None, message)
            return
        for empresa_id in list(self.active_connections.keys()):
            await self.broadcast_flota(empresa_id, message)

manager = ConnectionManager()
