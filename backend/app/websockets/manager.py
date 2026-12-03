from fastapi import WebSocket
from typing import Dict, List, Set, Optional
import asyncio
import logging

logger = logging.getLogger(__name__)

class ConnectionManager:
    def __init__(self):
        # empresa_id -> lista de conexiones activas para esa empresa específica
        self.active_connections: Dict[int, List[WebSocket]] = {}
        # Conexiones exclusivas de Superadmin (pueden ver eventos de toda la plataforma)
        self.superadmin_connections: Set[WebSocket] = set()
        # Mapeo de cada conexión WebSocket a su usuario y empresa para revocación inmediata
        self.connection_users: Dict[WebSocket, Optional[int]] = {}
        self.connection_empresas: Dict[WebSocket, int] = {}
        self.loop: Optional[asyncio.AbstractEventLoop] = None

    def set_loop(self, loop: asyncio.AbstractEventLoop):
        self.loop = loop

    async def connect(
        self,
        websocket: WebSocket,
        empresa_id: int,
        is_superadmin: bool = False,
        user_id: Optional[int] = None,
    ):
        if self.loop is None:
            try:
                self.loop = asyncio.get_running_loop()
            except RuntimeError:
                pass
        await websocket.accept()
        self.connection_users[websocket] = user_id
        self.connection_empresas[websocket] = empresa_id
        if is_superadmin:
            self.superadmin_connections.add(websocket)
        else:
            if empresa_id not in self.active_connections:
                self.active_connections[empresa_id] = []
            self.active_connections[empresa_id].append(websocket)

    def disconnect(self, websocket: WebSocket, empresa_id: int = 0):
        self.superadmin_connections.discard(websocket)
        tracked_emp = self.connection_empresas.pop(websocket, empresa_id)
        self.connection_users.pop(websocket, None)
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

    async def broadcast_flota(self, empresa_id: Optional[int], message: dict):
        """
        Envía telemetría, alertas o sincronizaciones en vivo EXCLUSIVAMENTE a:
        1. Los operadores y administradores de la empresa involucrada (empresa_id).
        2. Los Superadministradores de Copai.
        NINGUNA OTRA EMPRESA O CLIENTE PARTICULAR RECIBE ESTE MENSAJE.
        """
        payload = dict(message)
        payload["empresa_id"] = empresa_id
        destinatarios = set()

        # 1. Conexiones de la empresa dueña (si aplica)
        if empresa_id is not None and empresa_id in self.active_connections:
            for ws in self.active_connections[empresa_id]:
                destinatarios.add(ws)

        # 2. Conexiones de Superadmin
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
