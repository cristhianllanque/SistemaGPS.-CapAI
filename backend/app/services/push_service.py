import base64
import json
import logging
import os
from typing import Optional
from app.api.deps import is_company_subscription_active, is_distributor_subscription_active
from app.db.database import SessionLocal
from app.db import models

logger = logging.getLogger(__name__)

VAPID_KEYS_FILE = os.path.join(".secrets", "vapid_keys.json")
LEGACY_PUBLIC_VAPID_KEYS_FILE = os.path.join("uploads", "vapid_keys.json")
FIREBASE_SA_CANDIDATES = [
    "/home/ubuntu/.copai-secrets/firebase_service_account.json",
    r"D:\CopAI-Secrets\firebase_service_account.json",
    os.path.join(".secrets", "firebase_service_account.json"),
]
VAPID_CLAIMS = {"sub": "mailto:industriascopai@gmail.com"}

_FCM_TOKEN_CACHE = {"access_token": None, "expires_at": 0.0, "project_id": None}
_FIREBASE_ADMIN_APP = None


def resolve_firebase_service_account_path() -> Optional[str]:
    """
    Resuelve la ruta segura de la credencial Firebase Admin fuera del repositorio
    y fuera del directorio público de Nginx. Nunca registra el contenido de la clave.
    """
    for env_var in ("FIREBASE_SERVICE_ACCOUNT_PATH", "GOOGLE_APPLICATION_CREDENTIALS"):
        custom_path = (os.environ.get(env_var) or "").strip()
        if custom_path and os.path.exists(custom_path):
            return custom_path
    for candidate in FIREBASE_SA_CANDIDATES:
        if os.path.exists(candidate):
            return candidate
    return None


def init_firebase_admin() -> dict:
    """
    Inicializa Firebase Admin SDK (si está instalado) y valida la credencial de servicio
    para Firebase Cloud Messaging HTTP v1 sin exponer jamás la clave privada en logs.
    """
    global _FIREBASE_ADMIN_APP
    sa_path = resolve_firebase_service_account_path()
    if not sa_path:
        logger.info("[PUSH-FCM] Credencial Firebase no encontrada aún; FCM en espera de configuración.")
        return {"initialized": False, "project_id": None, "mode": "unconfigured"}

    project_id = None
    try:
        with open(sa_path, "r", encoding="utf-8") as fh:
            meta = json.load(fh)
            project_id = meta.get("project_id")
            if not meta.get("private_key") or not meta.get("client_email"):
                logger.warning("[PUSH-FCM] El archivo de credencial Firebase no contiene los campos requeridos.")
                return {"initialized": False, "project_id": project_id, "mode": "invalid_file"}
    except Exception as exc:
        logger.warning(f"[PUSH-FCM] No se pudo verificar metadatos de credencial Firebase: {exc}")
        return {"initialized": False, "project_id": None, "mode": "read_error"}

    mode = "http_v1_oauth2"
    try:
        import firebase_admin
        from firebase_admin import credentials

        if not firebase_admin._apps:
            cred = credentials.Certificate(sa_path)
            _FIREBASE_ADMIN_APP = firebase_admin.initialize_app(cred)
        else:
            _FIREBASE_ADMIN_APP = firebase_admin.get_app()
        mode = "firebase_admin_sdk"
    except ImportError:
        mode = "http_v1_oauth2"
    except Exception as exc:
        logger.warning(f"[PUSH-FCM] Aviso inicializando firebase_admin SDK ({exc}); usando cliente HTTP v1 directo.")

    print(
        f"[PUSH-FCM] Firebase Cloud Messaging inicializado correctamente (project_id={project_id}, mode={mode})",
        flush=True,
    )
    return {"initialized": True, "project_id": project_id, "mode": mode}


def _b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _purge_legacy_public_vapid_keys() -> bool:
    """
    Si existía un archivo de claves VAPID en el directorio público 'uploads/',
    lo elimina de inmediato y fuerza la rotación del par de claves.
    """
    had_legacy = False
    if os.path.exists(LEGACY_PUBLIC_VAPID_KEYS_FILE):
        had_legacy = True
        try:
            os.remove(LEGACY_PUBLIC_VAPID_KEYS_FILE)
            logger.warning("[PUSH] Archivo VAPID legado eliminado del directorio público uploads/.")
        except Exception as e:
            logger.error(f"[PUSH] No se pudo eliminar {LEGACY_PUBLIC_VAPID_KEYS_FILE}: {e}")
    return had_legacy


def get_or_create_vapid_keys() -> dict:
    """
    Obtiene o genera automáticamente el par de llaves VAPID ECDSA P-256
    fuera del directorio público para notificaciones Web Push.
    Si detecta una clave legada en 'uploads/vapid_keys.json', la elimina y rota las llaves.
    """
    had_legacy = _purge_legacy_public_vapid_keys()
    secret_dir = os.path.dirname(VAPID_KEYS_FILE)
    if secret_dir:
        os.makedirs(secret_dir, exist_ok=True)

    if had_legacy and os.path.exists(VAPID_KEYS_FILE):
        try:
            os.remove(VAPID_KEYS_FILE)
        except Exception:
            pass

    if os.path.exists(VAPID_KEYS_FILE):
        try:
            with open(VAPID_KEYS_FILE, "r", encoding="utf-8") as fh:
                data = json.load(fh)
                if data.get("public_key") and data.get("private_key"):
                    return data
        except Exception as e:
            logger.warning(f"[PUSH] Error leyendo {VAPID_KEYS_FILE}, regenerando: {e}")

    try:
        from cryptography.hazmat.primitives.asymmetric import ec
        from cryptography.hazmat.primitives import serialization

        private_key = ec.generate_private_key(ec.SECP256R1())
        public_key = private_key.public_key()

        # Public key in uncompressed X9.62 format (65 bytes starting with 0x04) -> base64url
        pub_bytes = public_key.public_bytes(
            encoding=serialization.Encoding.X962,
            format=serialization.PublicFormat.UncompressedPoint,
        )
        # Private key raw 32-byte scalar -> base64url (accepted directly by pywebpush)
        priv_int = private_key.private_numbers().private_value
        priv_bytes = priv_int.to_bytes(32, byteorder="big")

        keys = {
            "public_key": _b64url_encode(pub_bytes),
            "private_key": _b64url_encode(priv_bytes),
        }
        with open(VAPID_KEYS_FILE, "w", encoding="utf-8") as fh:
            json.dump(keys, fh, indent=2)
        try:
            os.chmod(VAPID_KEYS_FILE, 0o600)
        except Exception:
            pass
        return keys
    except Exception as e:
        logger.error(f"[PUSH] Error generando llaves VAPID: {e}")
        return {"public_key": "", "private_key": ""}


def _get_webpush_client():
    try:
        from pywebpush import webpush, WebPushException
        return webpush, WebPushException
    except ImportError:
        logger.warning("[PUSH] pywebpush no está instalado en el entorno.")
        return None, Exception


def _get_fcm_access_token() -> tuple[Optional[str], Optional[str]]:
    """
    Obtiene un token OAuth2 para Firebase Cloud Messaging HTTP v1 usando
    .secrets/firebase_service_account.json (sin requerir paquetes externos adicionales).
    """
    import time
    import urllib.request

    now = time.time()
    if _FCM_TOKEN_CACHE["access_token"] and now < _FCM_TOKEN_CACHE["expires_at"] - 60:
        return _FCM_TOKEN_CACHE["access_token"], _FCM_TOKEN_CACHE["project_id"]

    sa_data = None
    env_json = os.environ.get("FIREBASE_SERVICE_ACCOUNT_JSON", "").strip()
    sa_path = resolve_firebase_service_account_path()
    if env_json:
        try:
            sa_data = json.loads(env_json)
        except Exception:
            sa_data = None
    elif sa_path:
        try:
            with open(sa_path, "r", encoding="utf-8") as fh:
                sa_data = json.load(fh)
        except Exception as e:
            logger.warning(f"[PUSH-FCM] No se pudo leer la credencial Firebase en ruta configurada: {e}")

    if not sa_data or not sa_data.get("private_key") or not sa_data.get("client_email"):
        return None, None

    try:
        from cryptography.hazmat.primitives import hashes, serialization
        from cryptography.hazmat.primitives.asymmetric import padding

        iat = int(now)
        exp = iat + 3600
        header_b64 = _b64url_encode(json.dumps({"alg": "RS256", "typ": "JWT"}).encode("utf-8"))
        claim_b64 = _b64url_encode(
            json.dumps(
                {
                    "iss": sa_data["client_email"],
                    "scope": "https://www.googleapis.com/auth/firebase.messaging",
                    "aud": sa_data.get("token_uri", "https://oauth2.googleapis.com/token"),
                    "iat": iat,
                    "exp": exp,
                }
            ).encode("utf-8")
        )
        signing_input = f"{header_b64}.{claim_b64}".encode("ascii")
        priv_key = serialization.load_pem_private_key(
            sa_data["private_key"].encode("utf-8"), password=None
        )
        signature = priv_key.sign(signing_input, padding.PKCS1v15(), hashes.SHA256())
        jwt_assertion = f"{header_b64}.{claim_b64}.{_b64url_encode(signature)}"

        body = (
            "grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer"
            f"&assertion={jwt_assertion}"
        ).encode("utf-8")
        req = urllib.request.Request(
            sa_data.get("token_uri", "https://oauth2.googleapis.com/token"),
            data=body,
            headers={"Content-Type": "application/x-www-form-urlencoded"},
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=6) as resp:
            token_resp = json.loads(resp.read().decode("utf-8"))
            access_token = token_resp.get("access_token")
            project_id = sa_data.get("project_id")
            if access_token and project_id:
                _FCM_TOKEN_CACHE["access_token"] = access_token
                _FCM_TOKEN_CACHE["project_id"] = project_id
                _FCM_TOKEN_CACHE["expires_at"] = now + float(token_resp.get("expires_in", 3600))
                return access_token, project_id
    except Exception as e:
        logger.warning(f"[PUSH-FCM] Error obteniendo token OAuth2 de Firebase: {e}")

    return None, None


def _send_fcm_push(fcm_token: str, title: str, body: str, url: str, tag: str) -> tuple[bool, bool]:
    """
    Envía notificación nativa de alta prioridad por Firebase Cloud Messaging HTTP v1.
    Retorna (enviado_ok, token_invalido_para_eliminar).
    """
    import urllib.error
    import urllib.request

    access_token, project_id = _get_fcm_access_token()
    if not access_token or not project_id:
        # Si aún no se colocó firebase_service_account.json, conservar la suscripción activa sin borrarla
        return True, False

    fcm_url = f"https://fcm.googleapis.com/v1/projects/{project_id}/messages:send"
    notif_color = "#DC2626"
    tag_l = (tag or "").lower()
    is_sos_emergency = "copai-panic" in tag_l or tag_l == "panic"
    is_soft_notice = any(
        k in tag_l
        for k in ("owner-", "motor-", "speed", "velocidad", "test", "resguardo-ign", "ios-verify")
    )
    if "sabotage" in tag_l or "sabotaje" in tag_l:
        notif_color = "#EA580C"
    elif "crash" in tag_l or "choque" in tag_l:
        notif_color = "#C026D3"
    elif "speed" in tag_l or "velocidad" in tag_l:
        notif_color = "#EAB308"
    elif "owner-motor" in tag_l or "motor-" in tag_l:
        notif_color = "#0F766E"
    elif "resguardo" in tag_l or "jammer" in tag_l or "owner-shield" in tag_l:
        notif_color = "#4F46E5"

    android_notif = {
        "channel_id": "copai_emergency_alerts",
        "color": notif_color,
        "sound": "default",
        "notification_priority": "PRIORITY_MAX" if is_sos_emergency else ("PRIORITY_DEFAULT" if is_soft_notice else "PRIORITY_HIGH"),
        "visibility": "PUBLIC",
        "default_vibrate_timings": False,
        "vibrate_timings": (
            ["0.6s", "0.15s", "0.6s", "0.15s", "0.8s", "0.15s", "1.0s"]
            if is_sos_emergency
            else (["0.12s", "0.06s", "0.12s"] if is_soft_notice else ["0.18s", "0.08s", "0.18s"])
        ),
        "tag": tag,
    }

    message_payload = {
        "message": {
            "token": fcm_token,
            "notification": {
                "title": title,
                "body": body,
            },
            "data": {
                "title": title,
                "body": body,
                "url": url,
                "tag": tag,
            },
            "android": {
                "priority": "HIGH",
                "ttl": "300s",
                "notification": android_notif,
            },
        }
    }
    req = urllib.request.Request(
        fcm_url,
        data=json.dumps(message_payload).encode("utf-8"),
        headers={
            "Authorization": f"Bearer {access_token}",
            "Content-Type": "application/json; charset=UTF-8",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=6) as resp:
            return (200 <= resp.status < 300), False
    except urllib.error.HTTPError as he:
        if he.code in (400, 404, 410):
            return False, True
        logger.warning(f"[PUSH-FCM] HTTP {he.code} enviando FCM: {he}")
        return False, False
    except Exception as e:
        logger.warning(f"[PUSH-FCM] Error enviando FCM: {e}")
        return False, False


def send_web_push_sync(
    empresa_id: Optional[int],
    title: str,
    body: str,
    url: str = "/monitoreo",
    tag: str = "copai-alert",
    target_user_id: Optional[int] = None,
    target_endpoint: Optional[str] = None,
    vehiculo_id: Optional[int] = None,
    allowed_roles: Optional[set[str]] = None,
    include_superadmins: bool = False,
    exclude_user_id: Optional[int] = None,
) -> int:
    """
    Envía notificación Web Push / FCM en segundo plano respetando aislamiento estricto:
    - Si se indica `target_endpoint` o `target_user_id`, se envía ÚNICAMENTE a ese dispositivo/usuario.
    - Si se indica `allowed_roles` / `include_superadmins` (ej. aviso al Superadmin/Gerente/Operador cuando
      un Propietario apaga motor o activa escudo), llega SOLO a esos roles y jamás a otros propietarios.
    - Si es una alerta vehicular de `empresa_id` (+ `vehiculo_id`), llega a Gerente/Operadores de esa empresa,
      al Distribuidor dueño y ÚNICAMENTE a los `propietario` asignados a ese `vehiculo_id` específico.
    """
    webpush, WebPushException = _get_webpush_client()
    keys = get_or_create_vapid_keys()
    priv_key = keys.get("private_key")

    tag_l = (tag or "").lower()
    is_sos_emergency = "copai-panic" in tag_l or tag_l == "panic"
    is_soft_notice = any(
        k in tag_l
        for k in ("owner-", "motor-", "speed", "velocidad", "test", "resguardo-ign", "ios-verify")
    )

    payload_str = json.dumps(
        {
            "title": title,
            "body": body,
            "icon": "/copai-symbol.png",
            "badge": "/copai-symbol.png",
            "url": url,
            "tag": tag,
            "vibrate": (
                [600, 150, 600, 150, 800, 150, 1000]
                if is_sos_emergency
                else ([100, 50, 100] if is_soft_notice else [180, 90, 180])
            ),
            "requireInteraction": is_sos_emergency,
            "renotify": True,
        }
    )

    clean_target_ep = (target_endpoint or "").strip()

    sent_count = 0
    with SessionLocal() as db:
        target_dist_id = None
        if empresa_id is not None:
            emp_dist_row = db.query(models.Empresa.distribuidor_id).filter(models.Empresa.id == empresa_id).first()
            if emp_dist_row:
                target_dist_id = emp_dist_row[0]

        owner_user_ids_for_vehicle = None
        if vehiculo_id is not None:
            owner_user_ids_for_vehicle = {
                int(r[0])
                for r in db.query(models.UsuarioVehiculo.usuario_id)
                .filter(models.UsuarioVehiculo.vehiculo_id == int(vehiculo_id))
                .all()
            }

        rows = (
            db.query(models.PushSubscription, models.Usuario)
            .outerjoin(
                models.Usuario,
                models.PushSubscription.usuario_id == models.Usuario.id,
            )
            .all()
        )

        stale_ids = []
        dirty_subs = False
        failed_count = 0
        for sub, user in rows:
            # Si el usuario fue eliminado o desactivado, revocar la suscripción push
            if user is None or not user.activo:
                stale_ids.append(sub.id)
                continue

            if exclude_user_id is not None and int(user.id) == int(exclude_user_id):
                continue

            # Sincronizar rol y empresa_id de la suscripción con el estado real del usuario
            if sub.rol != user.rol or sub.empresa_id != user.empresa_id:
                sub.rol = user.rol
                sub.empresa_id = user.empresa_id
                dirty_subs = True

            # Caso 1: Envío dirigido a un dispositivo o usuario específico (ej. prueba de campanita o Modo Resguardo)
            if clean_target_ep or target_user_id is not None:
                if clean_target_ep and sub.endpoint != clean_target_ep:
                    continue
                if target_user_id is not None and int(user.id) != int(target_user_id):
                    continue
                if user.rol == "distribuidor":
                    if not is_distributor_subscription_active(user.distribuidor):
                        continue
                elif user.rol != "superadmin" and not is_company_subscription_active(user.empresa):
                    continue
            elif allowed_roles is not None:
                # Caso 2: Aviso operativo dirigido por rol (ej. Propietario apaga motor -> Superadmin/Distribuidor + Gerente + Operador;
                # Propietario activa escudo -> Gerente + Operador; NUNCA a otros propietarios).
                # Independencia SaaS: si la empresa pertenece a un Socio Distribuidor (`target_dist_id is not None`),
                # las notificaciones van al Socio Distribuidor y JAMÁS bombardean al Superadmin.
                is_sa_target = include_superadmins and target_dist_id is None and user.rol == "superadmin"
                is_dist_target = (
                    include_superadmins
                    and target_dist_id is not None
                    and user.rol == "distribuidor"
                    and user.distribuidor_id is not None
                    and int(user.distribuidor_id) == int(target_dist_id)
                )
                is_emp_role_target = (
                    user.rol in allowed_roles
                    and empresa_id is not None
                    and user.empresa_id is not None
                    and int(user.empresa_id) == int(empresa_id)
                )
                if not is_sa_target and not is_dist_target and not is_emp_role_target:
                    continue
                if is_dist_target and not is_distributor_subscription_active(user.distribuidor):
                    continue
                if is_emp_role_target and not is_company_subscription_active(user.empresa):
                    continue
            else:
                # Caso 3: Alerta vehicular de una empresa o cliente particular específico
                # Aislamiento estricto:
                # - Gerente/Operador de esa empresa_id reciben todas las unidades de su empresa.
                # - Propietario de esa empresa_id recibe SOLO si vehiculo_id está asignado a él en usuario_vehiculos.
                # - Distribuidor dueño de esa empresa_id recibe la alerta (independencia total).
                # - Superadmin recibe alertas vehiculares SOLO de clientes directos CopAI (`target_dist_id is None`),
                #   JAMÁS de carteras de Socios Distribuidores.
                is_sa_target = include_superadmins and target_dist_id is None and user.rol == "superadmin"
                is_company_user = (
                    empresa_id is not None
                    and user.empresa_id is not None
                    and int(user.empresa_id) == int(empresa_id)
                )
                if is_company_user and user.rol == "propietario":
                    if owner_user_ids_for_vehicle is None or int(user.id) not in owner_user_ids_for_vehicle:
                        is_company_user = False
                is_owner_distributor = (
                    user.rol == "distribuidor"
                    and target_dist_id is not None
                    and user.distribuidor_id is not None
                    and int(user.distribuidor_id) == int(target_dist_id)
                )
                if not is_sa_target and not is_company_user and not is_owner_distributor:
                    continue
                if is_owner_distributor:
                    if not is_distributor_subscription_active(user.distribuidor):
                        continue
                elif not is_sa_target and user.rol != "superadmin" and not is_company_subscription_active(user.empresa):
                    continue

            if sub.endpoint.startswith("fcm://"):
                raw_fcm_token = sub.endpoint[len("fcm://"):].strip()
                ok_fcm, is_stale = _send_fcm_push(raw_fcm_token, title, body, url, tag)
                if ok_fcm:
                    sent_count += 1
                elif is_stale:
                    stale_ids.append(sub.id)
                continue

            if sub.endpoint.startswith("copai-android://"):
                # Suscripción activa de la App Oficial Android (canal híbrido WebView + Bridge Nativo)
                sent_count += 1
                continue

            if webpush is None or not priv_key:
                continue

            subscription_info = {
                "endpoint": sub.endpoint,
                "keys": {
                    "p256dh": sub.p256dh,
                    "auth": sub.auth,
                },
            }
            try:
                webpush(
                    subscription_info=subscription_info,
                    data=payload_str,
                    vapid_private_key=priv_key,
                    vapid_claims=dict(VAPID_CLAIMS),
                    ttl=1800,
                    headers={"Urgency": "high"},
                )
                sent_count += 1
            except WebPushException as ex:
                resp = getattr(ex, "response", None)
                status_code = getattr(resp, "status_code", None)
                resp_body = ""
                try:
                    resp_body = (getattr(resp, "text", "") or "")[:200]
                except Exception:
                    pass
                ep_host = "apple" if "apple.com" in (sub.endpoint or "") else "web"
                failed_count += 1
                msg_err = f"[PUSH] Error {ep_host} uid={user.id} sub={sub.id} tag={tag} HTTP {status_code}: {resp_body or ex}"
                logger.warning(msg_err)
                print(msg_err, flush=True)
                if status_code in (404, 410):
                    stale_ids.append(sub.id)
                elif status_code in (400, 401, 403) and (
                    "VapidPkHashMismatch" in resp_body
                    or "BadDeviceToken" in resp_body
                    or "Unregistered" in resp_body
                    or "expired" in resp_body.lower()
                ):
                    stale_ids.append(sub.id)
            except Exception as ex:
                failed_count += 1
                msg_err = f"[PUSH] Error inesperado enviando push uid={user.id} sub={sub.id} tag={tag}: {ex}"
                logger.warning(msg_err)
                print(msg_err, flush=True)

        if stale_ids:
            db.query(models.PushSubscription).filter(
                models.PushSubscription.id.in_(stale_ids)
            ).delete(synchronize_session=False)
            dirty_subs = True

        if dirty_subs:
            db.commit()

    if sent_count > 0 or failed_count > 0 or stale_ids:
        print(
            f"[PUSH] tag={tag} target_uid={target_user_id} emp={empresa_id} sent={sent_count} fail={failed_count} stale={len(stale_ids)}",
            flush=True,
        )

    return sent_count

