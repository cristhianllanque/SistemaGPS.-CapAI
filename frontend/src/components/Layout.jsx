import React, { useState, useEffect, useCallback } from 'react';
import { Outlet, NavLink, useNavigate, useLocation } from 'react-router-dom';
import axios from 'axios';
import {
  LayoutDashboard, Radio, Truck, Users, Link2, Map, AlertTriangle, Route,
  LogOut, ChevronLeft, ChevronRight, Activity, Menu, Shield, Building2, Car, Smartphone, User, Bell, BellRing,
  Volume2, VolumeX, Gauge, X, Store
} from 'lucide-react';
import { useWebSocket } from 'react-use-websocket/dist/lib/use-websocket';
import AlertaPanicoModal from './AlertaPanicoModal';
import { siren } from '../utils/sound';
import { API_BASE_URL, WS_BASE_URL, getAssetUrl, isNativeApp, checkIsNativeApp } from '../config';
import { usePWA } from '../pwa/usePWA';
import InstallPwaModal from '../pwa/InstallPwaModal';
import MobileBottomNav from './MobileBottomNav';
import { emitLiveSync, readFlotaMessage, useLiveSync } from '../utils/liveSync';
import {
  clearVehicleAlertInAllFleetCaches,
  updateVehicleResguardoInAllFleetCaches,
  updateVehicleMotorStatusInAllFleetCaches
} from '../utils/fleet';
import {
  getNotificationPermissionState,
  subscribeUserToPush,
  unsubscribeUserFromPush,
  sendTestPushNotification,
  showSystemNotification
} from '../utils/pushNotifications';

const NAV_ITEMS = [
  { to: '/dashboard', icon: LayoutDashboard, label: 'Dashboard', roles: ['superadmin', 'distribuidor', 'admin'] },
  { to: '/distribuidores', icon: Store, label: 'Distribuidores', roles: ['superadmin'] },
  { to: '/empresas', icon: Building2, label: 'Empresas Clientes', roles: ['superadmin'] },
  { to: '/particulares', icon: Car, label: 'Clientes Particulares', distributorLabel: 'Mis Clientes', roles: ['superadmin', 'distribuidor'] },
  { to: '/dispositivos', icon: Radio, label: 'Dispositivos GPS', distributorLabel: 'Mi Stock GPS', roles: ['superadmin', 'distribuidor'] },
  { to: '/vehiculos', icon: Truck, label: 'Vehículos', ownerLabel: 'Mis Vehículos', roles: ['superadmin', 'admin', 'propietario'] },
  { to: '/conductores', icon: Users, label: 'Conductores', roles: ['superadmin', 'admin'] },
  { to: '/vinculacion', icon: Link2, label: 'Vinculación', roles: ['superadmin', 'admin'] },
  { to: '/monitoreo', icon: Map, label: 'Monitoreo GPS', roles: ['superadmin', 'distribuidor', 'admin', 'operador', 'propietario'] },
  { to: '/historial-rutas', icon: Route, label: 'Historial de Rutas', roles: ['superadmin', 'distribuidor', 'admin', 'operador', 'propietario'] },
  { to: '/alertas', icon: AlertTriangle, label: 'Alertas', roles: ['superadmin', 'distribuidor', 'admin', 'operador', 'propietario'] },
  { to: '/reportes', icon: Activity, label: 'Reportes', roles: ['superadmin', 'distribuidor', 'admin'] },
  { to: '/usuarios', icon: Shield, label: 'Usuarios y Accesos', roles: ['superadmin', 'distribuidor', 'admin'] },
];

export default function Layout() {
  const [collapsed, setCollapsed] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();
  const [empresa, setEmpresa] = useState(() => {
    const raw = localStorage.getItem('empresa');
    return (raw && raw !== 'null' && raw !== 'undefined') ? (JSON.parse(raw) || {}) : {};
  });
  const [usuario, setUsuario] = useState(() => JSON.parse(localStorage.getItem('usuario') || '{}') || {});
  const [token, setToken] = useState(() => localStorage.getItem('token'));
  const primaryColor = empresa?.color_primario || '#4F46E5';

  // Sincronizar perfil y empresa activa desde el servidor (detecta en caliente si Superadmin cambió al usuario de Empresa A a Empresa B)
  const syncUserProfile = useCallback(async () => {
    const currentToken = localStorage.getItem('token');
    if (!currentToken) return;
    try {
      const res = await axios.get(`${API_BASE_URL}/api/auth/me`, {
        headers: { Authorization: `Bearer ${currentToken}` },
        timeout: 7000
      });
      const { access_token, usuario: freshUser, empresa: freshEmp } = res.data || {};
      const prevEmpRaw = localStorage.getItem('empresa');
      const prevEmp = (prevEmpRaw && prevEmpRaw !== 'null' && prevEmpRaw !== 'undefined') ? (JSON.parse(prevEmpRaw) || {}) : {};
      const prevUserRaw = localStorage.getItem('usuario');
      const prevUser = (prevUserRaw && prevUserRaw !== 'null' && prevUserRaw !== 'undefined') ? (JSON.parse(prevUserRaw) || {}) : {};
      const companyChanged = Boolean(freshEmp && Number(prevEmp?.id || 0) !== Number(freshEmp?.id || 0));
      const roleChanged = Boolean(freshUser && prevUser?.rol && prevUser.rol !== freshUser.rol);

      if (access_token) {
        localStorage.setItem('token', access_token);
        if (companyChanged || roleChanged) {
          setToken(access_token);
        }
      }
      if (freshUser) {
        localStorage.setItem('usuario', JSON.stringify(freshUser));
        if (companyChanged || roleChanged || prevUser?.nombre !== freshUser.nombre || prevUser?.email !== freshUser.email) {
          setUsuario(freshUser);
        }
      }
      if (freshEmp) {
        localStorage.setItem('empresa', JSON.stringify(freshEmp));
        if (companyChanged || prevEmp?.nombre !== freshEmp.nombre || prevEmp?.logo_url !== freshEmp.logo_url || prevEmp?.color_primario !== freshEmp.color_primario) {
          setEmpresa(freshEmp);
        }
        if (companyChanged) {
          emitLiveSync({
            type: 'empresa_updated',
            empresa_id: freshEmp.id,
            empresa: freshEmp,
            company_switched: true
          });
          emitLiveSync({ type: 'connection_restored' });
        }
      }
    } catch (err) {
      if (err?.response?.status === 401) {
        localStorage.removeItem('token');
        localStorage.removeItem('usuario');
        localStorage.removeItem('empresa');
        navigate('/login', { replace: true });
      }
    }
  }, [navigate]);

  useEffect(() => {
    syncUserProfile();
  }, [syncUserProfile]);

  const [activeAlert, setActiveAlert] = useState(null);
  const [trackingAlert, setTrackingAlert] = useState(null);
  const [trackingMuted, setTrackingMuted] = useState(false);
  const [ignitionNotice, setIgnitionNotice] = useState(null);
  const [ignitionActionBusy, setIgnitionActionBusy] = useState(null);
  const ignitionDismissedAtRef = React.useRef({});
  const [speedNotice, setSpeedNotice] = useState(null);
  const speedNoticeTimerRef = React.useRef(null);
  const dismissedAlertIdsRef = React.useRef(new Set());
  const resolvedAlertIdsRef = React.useRef(new Set());
  const notifiedAlertKeysRef = React.useRef(new Set());
  const [pushPermission, setPushPermission] = useState(() => getNotificationPermissionState());
  const [pushToast, setPushToast] = useState('');

  const openIgnitionNotice = useCallback((notice, { force = false } = {}) => {
    if (!notice?.vehiculo_id) return;
    const vid = Number(notice.vehiculo_id);
    if (!force) {
      const dismissedAt = ignitionDismissedAtRef.current[vid];
      if (dismissedAt && Date.now() - dismissedAt < 20000) {
        return;
      }
    }
    setIgnitionActionBusy(null);
    setIgnitionNotice({
      vehiculo_id: vid,
      placa: notice.placa || 'Tu vehículo',
      fecha_hora: notice.fecha_hora || new Date().toISOString()
    });
  }, []);

  // Reconciliar si el usuario confirmó "Sí, fui yo" en otro dispositivo (ej. celular) mientras esta pestaña estuvo inactiva
  useEffect(() => {
    if (!ignitionNotice?.vehiculo_id) return;
    const vId = Number(ignitionNotice.vehiculo_id);
    let cancelled = false;
    const syncResguardoState = async () => {
      const activeTok = localStorage.getItem('token');
      if (!activeTok) return;
      try {
        const { data } = await axios.get(`${API_BASE_URL}/api/vehiculos/${vId}`, {
          headers: { Authorization: `Bearer ${activeTok}` },
          timeout: 5000,
        });
        if (!cancelled && data && data.modo_resguardo === false) {
          ignitionDismissedAtRef.current[vId] = Date.now();
          updateVehicleResguardoInAllFleetCaches(vId, { modo_resguardo: false });
          siren.stop();
          setIgnitionNotice((curr) => (curr && Number(curr.vehiculo_id) === vId ? null : curr));
        }
      } catch {
        // Silencioso
      }
    };
    const onFocusOrVisible = () => {
      if (document.visibilityState === 'visible') syncResguardoState();
    };
    window.addEventListener('focus', syncResguardoState);
    document.addEventListener('visibilitychange', onFocusOrVisible);
    const interval = setInterval(syncResguardoState, 8000);
    return () => {
      cancelled = true;
      window.removeEventListener('focus', syncResguardoState);
      document.removeEventListener('visibilitychange', onFocusOrVisible);
      clearInterval(interval);
    };
  }, [ignitionNotice?.vehiculo_id]);

  const applyAlertResolved = useCallback((msg) => {
    if (!msg) return;
    const resolvedIds = new Set(
      [msg.alerta_id, ...(Array.isArray(msg.resolved_ids) ? msg.resolved_ids : [])]
        .filter((x) => x != null)
        .map((x) => Number(x))
    );
    resolvedIds.forEach((rid) => {
      resolvedAlertIdsRef.current.add(rid);
      dismissedAlertIdsRef.current.add(rid);
    });
    if (msg.vehiculo_id) {
      clearVehicleAlertInAllFleetCaches(msg.vehiculo_id, {
        keepSabotaje: Boolean(msg.has_pending_sabotaje),
        keepPanico: Boolean(msg.has_pending_panico),
      });
    }
    const matchesResolved = (curr) => {
      if (!curr) return false;
      if (resolvedIds.has(Number(curr.id))) return true;
      if (
        msg.vehiculo_id != null &&
        Number(curr.vehiculo_id) === Number(msg.vehiculo_id) &&
        msg.alerta_tipo &&
        curr.tipo === msg.alerta_tipo
      ) {
        return true;
      }
      return false;
    };
    setActiveAlert((curr) => {
      if (matchesResolved(curr)) {
        siren.stop();
        return null;
      }
      return curr;
    });
    setTrackingAlert((curr) => {
      if (matchesResolved(curr)) {
        siren.stop();
        return null;
      }
      return curr;
    });
    emitLiveSync(msg);
  }, []);

  useEffect(() => {
    const onToast = (evt) => {
      if (!evt?.detail) return;
      setPushToast(String(evt.detail));
      setTimeout(() => setPushToast(''), 3200);
    };
    window.addEventListener('copai:toast', onToast);
    return () => window.removeEventListener('copai:toast', onToast);
  }, []);

  // Verificar si hay alertas críticas pendientes y avisos persistidos de encendido en Modo Resguardo ("¿Fuiste tú?")
  const checkPendingAlertsModal = useCallback(async (forceReopen = false) => {
    const activeTok = localStorage.getItem('token');
    if (!activeTok) return;
    try {
      const [alertsRes, ignRes] = await Promise.allSettled([
        axios.get(`${API_BASE_URL}/api/alertas/`, {
          headers: { Authorization: `Bearer ${activeTok}` },
          timeout: 6000
        }),
        axios.get(`${API_BASE_URL}/api/alertas/resguardo-encendidos`, {
          headers: { Authorization: `Bearer ${activeTok}` },
          timeout: 5000
        })
      ]);

      // 1. Reconciliar avisos persistidos de "🔑 Vehículo encendido · ¿Fuiste tú?" (incluso si el celular estuvo bloqueado)
      if (ignRes.status === 'fulfilled' && Array.isArray(ignRes.value?.data)) {
        const pendingIgns = ignRes.value.data;
        if (pendingIgns.length > 0) {
          const topIgn = pendingIgns[0];
          const ignKey = `ign:${topIgn.vehiculo_id}:${topIgn.fecha_hora || ''}`;
          const isNewIgn = !notifiedAlertKeysRef.current.has(ignKey);
          notifiedAlertKeysRef.current.add(ignKey);
          openIgnitionNotice({
            vehiculo_id: topIgn.vehiculo_id,
            placa: topIgn.placa,
            fecha_hora: topIgn.fecha_hora || new Date().toISOString()
          });
          if (isNewIgn && getNotificationPermissionState() === 'granted') {
            siren.playResguardoNotice();
          }
        }
      }

      if (alertsRes.status !== 'fulfilled') return;
      const data = alertsRes.value?.data;
      const pendingList = Array.isArray(data)
        ? data.filter(
            (a) =>
              (!a.estado || a.estado === 'pendiente') &&
              !resolvedAlertIdsRef.current.has(Number(a.id || a.alerta_id))
          )
        : [];
      if (pendingList.length === 0) {
        // Si ya no queda ninguna alerta pendiente (fue atendida por otro usuario o dispositivo),
        // cerrar de inmediato el modal, la barra de seguimiento y silenciar la sirena.
        setActiveAlert((curr) => {
          if (curr) siren.stop();
          return null;
        });
        setTrackingAlert((curr) => {
          if (curr) siren.stop();
          return null;
        });
        siren.stop();
        return;
      }

      // Ordenar siempre de la más reciente a la más antigua
      const sortedPending = [...pendingList].sort((a, b) => {
        const idA = Number(a.id || a.alerta_id || 0);
        const idB = Number(b.id || b.alerta_id || 0);
        return idB - idA;
      });
      const pendingIds = new Set(sortedPending.map((a) => Number(a.id || a.alerta_id)));

      // Si el modal abierto ya fue atendido por otro usuario/dispositivo, cerrarlo y apagar sirena
      setActiveAlert((curr) => {
        if (curr && !pendingIds.has(Number(curr.id))) {
          siren.stop();
          return null;
        }
        return curr;
      });

      // Mantener sincronizada la barra de seguimiento si había un caso minimizado todavía pendiente
      setTrackingAlert((currTrack) => {
        if (!currTrack) return null;
        const stillOpen = sortedPending.find((a) => Number(a.id || a.alerta_id) === Number(currTrack.id));
        if (!stillOpen) {
          siren.stop();
          return null;
        }
        return {
          ...currTrack,
          velocidad: stillOpen.velocidad ?? currTrack.velocidad,
          bateria_ext: stillOpen.bateria_ext ?? currTrack.bateria_ext,
          fecha_hora: stillOpen.fecha_hora || currTrack.fecha_hora
        };
      });

      const makeDismissKey = (item) =>
        `${Number(item.id || item.alerta_id)}:${item.fecha_hora || ''}`;

      // Priorizar alertas no descartadas manualmente (primero la más reciente de pánico/sabotaje, luego velocidad)
      const candidates = forceReopen
        ? sortedPending
        : sortedPending.filter((a) => !dismissedAlertIdsRef.current.has(makeDismissKey(a)));
      const critical = candidates.find((a) => a.tipo !== 'exceso_velocidad') || candidates[0];
      if (!critical) return;

      const critId = Number(critical.id || critical.alerta_id);

      // Si es un seguimiento de "No fui yo" (encendido_no_autorizado), mantenerlo directo en la barra roja superior
      // marcando el vehículo en rojo sin tapar el mapa con un modal invasivo.
      if (critical.tipo === 'encendido_no_autorizado' && !forceReopen) {
        setTrackingAlert((currTrack) => {
          if (currTrack && Number(currTrack.id) === critId) return currTrack;
          return {
            id: critId,
            vehiculo_id: critical.vehiculo_id,
            placa: critical.placa,
            conductor_nombre: critical.conductor_nombre || critical.conductor,
            latitud: critical.latitud,
            longitud: critical.longitud,
            tipo: 'encendido_no_autorizado',
            fecha_hora: critical.fecha_hora || new Date().toISOString()
          };
        });
        return;
      }

      const alertKey = `${critId}:${critical.tipo || 'panico'}:${critical.fecha_hora || ''}:${critical.velocidad || ''}`;
      const isNewDetection = !notifiedAlertKeysRef.current.has(alertKey);
      notifiedAlertKeysRef.current.add(alertKey);

      setActiveAlert((curr) => {
        if (
          curr &&
          Number(curr.id) === critId &&
          curr.fecha_hora === critical.fecha_hora
        ) {
          return curr;
        }
        return {
          id: critId,
          vehiculo_id: critical.vehiculo_id,
          placa: critical.placa,
          conductor_nombre: critical.conductor_nombre || critical.conductor,
          latitud: critical.latitud,
          longitud: critical.longitud,
          bateria_ext: critical.bateria_ext,
          bateria_int: critical.bateria_int,
          bateria_porcentaje: critical.bateria_porcentaje,
          velocidad: critical.velocidad,
          limite: critical.limite,
          tipo: critical.tipo || 'panico',
          fecha_hora: critical.fecha_hora || new Date().toISOString()
        };
      });

      const bellEnabled = getNotificationPermissionState() === 'granted';
      if ((isNewDetection || forceReopen) && bellEnabled) {
        const critTipo = critical.tipo || 'panico';
        if (critTipo === 'panico') {
          siren.start();
        } else if (critTipo === 'exceso_velocidad') {
          siren.playSoftActivityChime();
        } else {
          // Sabotaje, Choque, Jammer y Movimiento en Resguardo: tono armónico suave (solo SOS usa sirena fuerte)
          siren.playGentleAlertChime();
        }
        const isSab = critTipo === 'sabotaje';
        const isCrash = critTipo === 'choque';
        const isSpd = critTipo === 'exceso_velocidad';
        const isJam = critTipo === 'jammer';
        const isMov = critTipo === 'movimiento_resguardo';
        if (
          isNewDetection &&
          (checkIsNativeApp() || (typeof document !== 'undefined' && document.visibilityState !== 'visible'))
        ) {
          const title = isSab
            ? `🟠 ¡SABOTAJE DE BATERÍA! (${critical.placa || 'UNIDAD'})`
            : isCrash
            ? `💥 ¡POSIBLE CHOQUE / CAÍDA! (${critical.placa || 'UNIDAD'})`
            : isSpd
            ? `🟡 ¡EXCESO DE VELOCIDAD! (${critical.placa || 'UNIDAD'})`
            : isJam
            ? `🟣 ¡POSIBLE JAMMER DETECTADO! (${critical.placa || 'UNIDAD'})`
            : isMov
            ? `🟣 ¡MOVIMIENTO EN MODO RESGUARDO! (${critical.placa || 'UNIDAD'})`
            : `🔴 ¡BOTÓN DE PÁNICO! (${critical.placa || 'UNIDAD'})`;
          const body = isSab
            ? `Corte de batería principal detectado (${critical.bateria_ext ?? 0}V).`
            : isCrash
            ? `Impacto fuerte detectado (${critical.velocidad ?? 0} km/h). ¡Verifica de inmediato!`
            : isSpd
            ? `Circula a ${critical.velocidad || 0} km/h (Límite: ${critical.limite || 90} km/h).`
            : isJam
            ? `Interferencia RF / posible inhibidor de señal (Jammer) detectado por el GPS.`
            : isMov
            ? `Movimiento o remolque detectado en Modo Resguardo.`
            : `Emergencia SOS activada en unidad ${critical.placa || ''}.`;
          const unifiedTag = isSab
            ? `copai-sabotage-${critical.vehiculo_id}`
            : isCrash
            ? `copai-crash-${critical.vehiculo_id}`
            : isSpd
            ? `copai-speed-${critical.vehiculo_id}`
            : isJam
            ? `copai-jammer-${critical.vehiculo_id}`
            : isMov
            ? `copai-resguardo-${critical.vehiculo_id}`
            : `copai-panic-${critical.vehiculo_id}`;
          showSystemNotification(title, body, unifiedTag);
        }
      }
    } catch {}
  }, []);

  useEffect(() => {
    const forceFromUrl = typeof window !== 'undefined' && window.location.search.includes('alerta=1');
    checkPendingAlertsModal(forceFromUrl);
    // Vigilancia continua cada 3 segundos (mantenida viva en segundo plano por el canal silencioso en Android)
    const pollInterval = setInterval(() => {
      checkPendingAlertsModal(false);
    }, 3000);
    return () => clearInterval(pollInterval);
  }, [checkPendingAlertsModal]);

  // Aviso sonoro intermitente suave mientras una alerta está "En Seguimiento" en el mapa (si no se silenció)
  useEffect(() => {
    if (!trackingAlert || activeAlert || trackingMuted) return;
    if (getNotificationPermissionState() !== 'granted') return;
    const reminderId = setInterval(() => {
      if (trackingAlert?.tipo === 'panico') {
        siren.playGentleAlertChime();
      } else {
        siren.playSoftActivityChime();
      }
    }, 15000);
    return () => clearInterval(reminderId);
  }, [trackingAlert, activeAlert, trackingMuted]);

  // Si el usuario tocó la notificación Push "🔑 Vehículo encendido (?resguardo_ign=...)", abrir la tarjeta interactiva ¿Fuiste tú?
  useEffect(() => {
    try {
      const params = new URLSearchParams(location.search || '');
      const ignVehId = params.get('resguardo_ign');
      if (ignVehId) {
        const placaParam = params.get('placa') || 'Tu vehículo';
        openIgnitionNotice({
          vehiculo_id: Number(ignVehId),
          placa: placaParam,
          fecha_hora: new Date().toISOString()
        }, { force: true });
        if (getNotificationPermissionState() === 'granted') {
          siren.playResguardoNotice();
        }
        // Limpiar el parámetro de la URL sin perder la tarjeta en pantalla
        navigate(location.pathname || '/monitoreo', { replace: true });
      }
    } catch {}
  }, [location.search, location.pathname, navigate]);

  // Escuchar eventos Push del Service Worker (tanto al recibir push en el bolsillo como al tocar la notificación)
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
    const onSwMessage = (event) => {
      const isSosTag = (t) => t.includes('copai-panic');
      const isGentleAlertTag = (t) =>
        t.includes('copai-sabotage') ||
        t.includes('copai-crash') ||
        t.includes('copai-jammer') ||
        (t.includes('copai-resguardo') && !t.includes('copai-resguardo-ign'));
      const isSoftNoticeTag = (t) =>
        t.includes('copai-owner-') ||
        t.includes('copai-motor-') ||
        t.includes('speed') ||
        t.includes('copai-test-alert') ||
        t.includes('copai-ios-verify');

      if (event.data?.type === 'COPAI_NOTIFICATION_CLICK') {
        const clickUrl = String(event.data?.url || '');
        const clickTag = String(event.data?.tag || '').toLowerCase();
        if (clickUrl.includes('resguardo_ign=') || clickTag.includes('copai-resguardo-ign')) {
          try {
            const parsedUrl = new URL(clickUrl, window.location.origin);
            const vId = Number(parsedUrl.searchParams.get('resguardo_ign') || 0);
            const pl = parsedUrl.searchParams.get('placa') || 'Tu vehículo';
            if (vId) {
              openIgnitionNotice({ vehiculo_id: vId, placa: pl, fecha_hora: new Date().toISOString() }, { force: true });
            }
          } catch {}
          if (getNotificationPermissionState() === 'granted') {
            siren.playResguardoNotice();
          }
          return;
        }
        if (isSoftNoticeTag(clickTag)) {
          if (getNotificationPermissionState() === 'granted') {
            siren.playSoftActivityChime();
          }
          return;
        }
        dismissedAlertIdsRef.current.clear();
        if (getNotificationPermissionState() === 'granted') {
          if (isSosTag(clickTag)) {
            siren.start();
          } else if (isGentleAlertTag(clickTag) || clickUrl.includes('resguardo_alert')) {
            siren.playGentleAlertChime();
          }
        }
        checkPendingAlertsModal(true);
      } else if (event.data?.type === 'COPAI_PUSH_RECEIVED') {
        const pushTag = String(event.data?.tag || '').toLowerCase();
        const pushUrl = String(event.data?.url || '');
        if (pushTag === 'copai-test-alert' || pushTag === 'copai-ios-verify') return;
        if (getNotificationPermissionState() === 'granted') {
          if (pushTag.includes('copai-resguardo-ign') || pushUrl.includes('resguardo_ign=')) {
            siren.playResguardoNotice();
            try {
              const parsedUrl = new URL(pushUrl, window.location.origin);
              const vId = Number(parsedUrl.searchParams.get('resguardo_ign') || 0);
              const pl = parsedUrl.searchParams.get('placa') || 'Tu vehículo';
              if (vId) {
                openIgnitionNotice({ vehiculo_id: vId, placa: pl, fecha_hora: new Date().toISOString() });
              }
            } catch {}
          } else if (isSosTag(pushTag)) {
            siren.start();
            checkPendingAlertsModal(false);
          } else if (isGentleAlertTag(pushTag)) {
            siren.playGentleAlertChime();
            checkPendingAlertsModal(false);
          } else {
            // Avisos informativos (corte/desbloqueo de motor, escudo de propietario, exceso de velocidad, etc.):
            // JAMÁS disparar sirena fuerte; solo campanilla suave.
            siren.playSoftActivityChime();
          }
        }
      }
    };
    navigator.serviceWorker.addEventListener('message', onSwMessage);
    return () => navigator.serviceWorker.removeEventListener('message', onSwMessage);
  }, [checkPendingAlertsModal]);

  // Si el usuario tiene permiso concedido y no apagó la campana, sincronizar este dispositivo con la cuenta activa.
  // Si entra por primera vez (permission === 'default'), solicitarle permiso al primer toque para activar alertas automáticamente.
  useEffect(() => {
    if (!token) return;
    const userPref = localStorage.getItem('copai_push_enabled');
    if (userPref === 'false') {
      setPushPermission('default');
      siren.setKeepAlive(false);
      return;
    }

    const isAndroidApp = checkIsNativeApp() || (typeof window !== 'undefined' && Boolean(window.CopaiAndroidBridge));
    if (isAndroidApp) {
      subscribeUserToPush(token, false).then((res) => {
        setPushPermission(getNotificationPermissionState());
        if (res?.ok) {
          siren.setKeepAlive(true);
        }
      });
      const onFcmTokenReady = () => {
        const currentTok = localStorage.getItem('token') || token;
        if (!currentTok || localStorage.getItem('copai_push_enabled') === 'false') return;
        subscribeUserToPush(currentTok, false).then(() => {
          setPushPermission(getNotificationPermissionState());
        });
      };
      window.addEventListener('copai:fcm-token', onFcmTokenReady);
      return () => window.removeEventListener('copai:fcm-token', onFcmTokenReady);
    }

    if (typeof window !== 'undefined' && 'Notification' in window) {
      if (Notification.permission === 'granted') {
        subscribeUserToPush(token, false).then((res) => {
          setPushPermission(getNotificationPermissionState());
          if (res?.ok) {
            siren.setKeepAlive(true);
          }
        });
        return;
      }

      if (Notification.permission === 'default' && !localStorage.getItem('copai_push_prompted_once')) {
        const autoPromptOnFirstInteraction = async () => {
          window.removeEventListener('click', autoPromptOnFirstInteraction, true);
          window.removeEventListener('touchend', autoPromptOnFirstInteraction, true);
          localStorage.setItem('copai_push_prompted_once', 'true');
          const activeTok = localStorage.getItem('token') || token;
          if (!activeTok) return;
          const res = await subscribeUserToPush(activeTok, true);
          setPushPermission(getNotificationPermissionState());
          if (res?.ok) {
            siren.setKeepAlive(true);
            await sendTestPushNotification(activeTok, res.endpoint);
            setPushToast('🔔 ¡Notificaciones permitidas y activadas en tu teléfono!');
            setTimeout(() => setPushToast(''), 3500);
          }
        };
        window.addEventListener('click', autoPromptOnFirstInteraction, true);
        window.addEventListener('touchend', autoPromptOnFirstInteraction, true);
        return () => {
          window.removeEventListener('click', autoPromptOnFirstInteraction, true);
          window.removeEventListener('touchend', autoPromptOnFirstInteraction, true);
        };
      }
    }

    setPushPermission(getNotificationPermissionState());
    siren.setKeepAlive(false);
  }, [token, usuario?.id]);

  const handleTogglePushNotifications = async () => {
    const currentState = getNotificationPermissionState();

    // Si la campana está VERDE (activa y registrada en servidor), el usuario puede desactivarla (pasa a PLOMO)
    if (currentState === 'granted') {
      await unsubscribeUserFromPush(token, { preservePreference: false });
      setPushPermission('default');
      setPushToast('🔕 Alertas desactivadas en este teléfono. Toca la campana cuando quieras activarlas.');
      setTimeout(() => setPushToast(''), 3200);
      return;
    }

    // Si la campana está PLOMO (desactivada), pedir permiso real y registrar el dispositivo en el servidor
    if (currentState === 'unsupported') {
      if (isIOS && !isStandalone) {
        setShowPrompt(true);
        setPushToast('En iPhone: agrega primero la App a Inicio para recibir notificaciones.');
        setTimeout(() => setPushToast(''), 4000);
        return;
      }
      setPushToast('Este visor no soporta Push en segundo plano. Abre industriascopai.com en Chrome para activar alertas con pantalla bloqueada.');
      setTimeout(() => setPushToast(''), 4800);
      return;
    }

    const result = await subscribeUserToPush(token, true);
    const nextState = getNotificationPermissionState();
    setPushPermission(nextState);

    if (result.ok && nextState === 'granted') {
      siren.playSoftActivityChime();
      await sendTestPushNotification(token, result.endpoint);
      setPushToast('🔔 ¡Alertas activadas en este dispositivo! Recibirás sonido y vibración.');
      setTimeout(() => setPushToast(''), 3500);
    } else if (result.reason === 'denied') {
      setPushToast('Permiso de notificaciones bloqueado en los ajustes de tu teléfono.');
      setTimeout(() => setPushToast(''), 4000);
    } else {
      setPushToast('No se pudo registrar Push en este visor. Usa Chrome o habilita el permiso de notificaciones.');
      setTimeout(() => setPushToast(''), 4500);
    }
  };

  // Sincronizar cabecera/colores/logo y empresa asignada en caliente si se actualiza la empresa o el usuario
  useLiveSync(['empresas', 'usuarios'], (detail) => {
    if (detail?.entity === 'usuarios') {
      syncUserProfile();
    }
    const updatedEmp = detail?.empresa;
    if (updatedEmp && (detail?.company_switched || (empresa?.id && Number(updatedEmp.id) === Number(empresa.id)))) {
      setEmpresa((prev) => {
        const merged = detail?.company_switched ? { ...updatedEmp } : { ...prev, ...updatedEmp };
        localStorage.setItem('empresa', JSON.stringify(merged));
        return merged;
      });
    }
  }, true);

  // Hook de PWA oficial para Android e iOS
  const {
    isInstallable,
    isStandalone,
    isIOS,
    isAndroid,
    showPrompt,
    setShowPrompt,
    triggerInstall,
    dismissPrompt
  } = usePWA(empresa);

  // Authenticated WebSocket connection with JWT token query parameter
  const activeEmpresaId = usuario?.rol === 'distribuidor' ? 0 : (empresa?.id || 1);
  const WS_URL = token 
    ? `${WS_BASE_URL}/ws/flota/${activeEmpresaId}?token=${token}` 
    : null;
  
  const { lastJsonMessage, readyState } = useWebSocket(WS_URL, {
    share: true,
    shouldReconnect: (closeEvent) => closeEvent.code !== 1008,
    reconnectInterval: 3000,
    onMessage: (event) => {
      const message = readFlotaMessage(event);
      if (!message) return;
      const isAuthorizedMsg = message.target_user_id != null
        ? Number(message.target_user_id) === Number(usuario?.id)
        : (
            usuario?.rol === 'superadmin' ||
            (usuario?.rol === 'distribuidor' && usuario?.distribuidor_id && Number(message.distribuidor_id) === Number(usuario.distribuidor_id)) ||
            (empresa?.id && Number(message.empresa_id) === Number(empresa.id))
          );
      if (!isAuthorizedMsg) return;

      // Procesar alert_resolved directamente en onMessage para que nunca se pierda si llega otra trama en el mismo instante
      if (message.type === 'alert_resolved') {
        applyAlertResolved(message);
        return;
      }
      if (message.type === 'motor_control_updated' && message.vehiculo_id) {
        updateVehicleMotorStatusInAllFleetCaches(message.vehiculo_id, message);
      }
      if (['entity_updated', 'empresa_updated', 'motor_control_updated'].includes(message.type)) {
        emitLiveSync(message);
      }
    },
  });

  useEffect(() => {
    if (readyState === 1) emitLiveSync({ type: 'connection_restored' });
  }, [readyState]);

  useEffect(() => {
    const refreshVisible = () => {
      if (document.visibilityState === 'visible') {
        syncUserProfile();
        checkPendingAlertsModal();
        emitLiveSync({ type: 'connection_restored' });
        const activeTok = localStorage.getItem('token');
        if (activeTok && getNotificationPermissionState() === 'granted') {
          subscribeUserToPush(activeTok, false).catch(() => {});
        }
      }
    };
    document.addEventListener('visibilitychange', refreshVisible);
    window.addEventListener('online', refreshVisible);
    window.addEventListener('pageshow', refreshVisible);
    return () => {
      document.removeEventListener('visibilitychange', refreshVisible);
      window.removeEventListener('online', refreshVisible);
      window.removeEventListener('pageshow', refreshVisible);
    };
  }, []);

  useEffect(() => {
    if (!lastJsonMessage) return;

    // Aislamiento estricto por usuario (para eventos privados de Modo Resguardo), por distribuidor y por empresa (para eventos de flota)
    if (lastJsonMessage.target_user_id != null) {
      if (Number(lastJsonMessage.target_user_id) !== Number(usuario?.id)) {
        return;
      }
    } else if (usuario?.rol === 'distribuidor') {
      if (!lastJsonMessage.distribuidor_id || !usuario?.distribuidor_id || Number(lastJsonMessage.distribuidor_id) !== Number(usuario.distribuidor_id)) {
        return;
      }
    } else if (usuario?.rol !== 'superadmin') {
      if (!lastJsonMessage.empresa_id || !empresa?.id || Number(lastJsonMessage.empresa_id) !== Number(empresa.id)) {
        return;
      }
    }

    const bellEnabled = getNotificationPermissionState() === 'granted';

    if (lastJsonMessage.type === 'panic_alert') {
      dismissedAlertIdsRef.current.delete(Number(lastJsonMessage.alerta_id));
      if (bellEnabled) {
        siren.start();
        try { if (typeof navigator !== 'undefined' && navigator.vibrate) navigator.vibrate([600, 140, 600, 140, 850]); } catch {}
        if (checkIsNativeApp() || (typeof document !== 'undefined' && document.visibilityState !== 'visible')) {
          showSystemNotification(
            `🚨 ¡BOTÓN DE PÁNICO! (${lastJsonMessage.placa || 'UNIDAD'})`,
            `Emergencia SOS activada por ${lastJsonMessage.conductor || 'conductor'}.`,
            `copai-panic-${lastJsonMessage.vehiculo_id}`
          );
        }
      }
      
      // Show modal when panic alert comes via websocket
      setActiveAlert({
        id: lastJsonMessage.alerta_id,
        vehiculo_id: lastJsonMessage.vehiculo_id,
        placa: lastJsonMessage.placa,
        conductor_nombre: lastJsonMessage.conductor,
        latitud: lastJsonMessage.latitud,
        longitud: lastJsonMessage.longitud,
        tipo: 'panico',
        fecha_hora: lastJsonMessage.fecha_hora || new Date().toISOString()
      });
      emitLiveSync({ type: 'entity_updated', entity: 'alertas', empresa_id: lastJsonMessage.empresa_id });
    } else if (lastJsonMessage.type === 'speed_alert') {
      // Aviso informativo de exceso de velocidad (sin modal bloqueante ni botón "Atender")
      if (bellEnabled) {
        siren.playSoftActivityChime();
        if (checkIsNativeApp() || (typeof document !== 'undefined' && document.visibilityState !== 'visible')) {
          showSystemNotification(
            `🟡 Exceso de velocidad (${lastJsonMessage.placa || 'UNIDAD'})`,
            `${lastJsonMessage.conductor || 'Unidad'} alcanzó ${lastJsonMessage.velocidad} km/h (Límite: ${lastJsonMessage.limite} km/h).`,
            `copai-speed-${lastJsonMessage.vehiculo_id}`
          );
        }
      }

      if (speedNoticeTimerRef.current) {
        clearTimeout(speedNoticeTimerRef.current);
      }
      setSpeedNotice({
        vehiculo_id: lastJsonMessage.vehiculo_id,
        placa: lastJsonMessage.placa,
        conductor: lastJsonMessage.conductor,
        velocidad: lastJsonMessage.velocidad,
        limite: lastJsonMessage.limite,
        fecha_hora: lastJsonMessage.fecha_hora || new Date().toISOString()
      });
      speedNoticeTimerRef.current = setTimeout(() => {
        setSpeedNotice(null);
      }, 9000);
      emitLiveSync({ type: 'entity_updated', entity: 'alertas', empresa_id: lastJsonMessage.empresa_id });
    } else if (lastJsonMessage.type === 'sabotage_alert') {
      dismissedAlertIdsRef.current.delete(Number(lastJsonMessage.alerta_id));
      if (bellEnabled) {
        siren.playGentleAlertChime();
        if (checkIsNativeApp() || (typeof document !== 'undefined' && document.visibilityState !== 'visible')) {
          showSystemNotification(
            `🛡️ ¡SABOTAJE DE BATERÍA! (${lastJsonMessage.placa || 'UNIDAD'})`,
            `Corte de energía detectado (${lastJsonMessage.bateria_ext ?? 0}V).`,
            `copai-sabotage-${lastJsonMessage.vehiculo_id}`
          );
        }
      }
      setActiveAlert({
        id: lastJsonMessage.alerta_id,
        vehiculo_id: lastJsonMessage.vehiculo_id,
        placa: lastJsonMessage.placa,
        conductor_nombre: lastJsonMessage.conductor,
        latitud: lastJsonMessage.latitud,
        longitud: lastJsonMessage.longitud,
        bateria_ext: lastJsonMessage.bateria_ext,
        bateria_int: lastJsonMessage.bateria_int,
        bateria_porcentaje: lastJsonMessage.bateria_porcentaje,
        tipo: 'sabotaje',
        fecha_hora: lastJsonMessage.fecha_hora || new Date().toISOString()
      });
      emitLiveSync({ type: 'entity_updated', entity: 'alertas', empresa_id: lastJsonMessage.empresa_id });
    } else if (lastJsonMessage.type === 'crash_alert') {
      dismissedAlertIdsRef.current.delete(Number(lastJsonMessage.alerta_id));
      if (bellEnabled) {
        siren.playGentleAlertChime();
        if (checkIsNativeApp() || (typeof document !== 'undefined' && document.visibilityState !== 'visible')) {
          showSystemNotification(
            `💥 ¡POSIBLE CHOQUE / CAÍDA! (${lastJsonMessage.placa || 'UNIDAD'})`,
            `Impacto fuerte detectado (${lastJsonMessage.velocidad ?? 0} km/h).`,
            `copai-crash-${lastJsonMessage.vehiculo_id}`
          );
        }
      }
      setActiveAlert({
        id: lastJsonMessage.alerta_id,
        vehiculo_id: lastJsonMessage.vehiculo_id,
        placa: lastJsonMessage.placa,
        conductor_nombre: lastJsonMessage.conductor,
        latitud: lastJsonMessage.latitud,
        longitud: lastJsonMessage.longitud,
        velocidad: lastJsonMessage.velocidad,
        tipo: 'choque',
        message: lastJsonMessage.message,
        fecha_hora: lastJsonMessage.fecha_hora || new Date().toISOString()
      });
      emitLiveSync({ type: 'entity_updated', entity: 'alertas', empresa_id: lastJsonMessage.empresa_id });
    } else if (lastJsonMessage.type === 'resguardo_updated') {
      if (lastJsonMessage.vehiculo_id) {
        updateVehicleResguardoInAllFleetCaches(lastJsonMessage.vehiculo_id, lastJsonMessage);
        if (lastJsonMessage.modo_resguardo === false) {
          const vId = Number(lastJsonMessage.vehiculo_id);
          ignitionDismissedAtRef.current[vId] = Date.now();
          setIgnitionNotice((curr) => {
            if (curr && Number(curr.vehiculo_id) === vId) {
              siren.stop();
              return null;
            }
            return curr;
          });
        }
      }
      emitLiveSync(lastJsonMessage);
    } else if (lastJsonMessage.type === 'resguardo_ignition_resolved') {
      const vId = Number(lastJsonMessage.vehiculo_id);
      if (vId) {
        ignitionDismissedAtRef.current[vId] = Date.now();
        setIgnitionNotice((curr) => (curr && Number(curr.vehiculo_id) === vId ? null : curr));
      }
      if (lastJsonMessage.alerta?.id) {
        dismissedAlertIdsRef.current.add(`${Number(lastJsonMessage.alerta.id)}:${lastJsonMessage.alerta.fecha_hora || ''}`);
        setTrackingAlert(lastJsonMessage.alerta);
        setTrackingMuted(true);
        emitLiveSync({
          type: 'resguardo_tracking_started',
          entity: 'alertas',
          vehiculo_id: vId,
          alerta: lastJsonMessage.alerta,
        });
      }
      siren.stop();
    } else if (lastJsonMessage.type === 'resguardo_ignition_notice') {
      // Aviso suave con campanilla amable (sin sirena estridente): el usuario elige "¿Fuiste tú?"
      if (bellEnabled) {
        siren.playResguardoNotice();
        if (checkIsNativeApp() || (typeof document !== 'undefined' && document.visibilityState !== 'visible')) {
          showSystemNotification(
            `🔑 Vehículo encendido (${lastJsonMessage.placa || 'Unidad'})`,
            `Tu vehículo fue encendido con Modo Resguardo activo. Toca para confirmar si fuiste tú.`,
            `copai-resguardo-ign-${lastJsonMessage.vehiculo_id}`
          );
        }
      }
      openIgnitionNotice({
        vehiculo_id: lastJsonMessage.vehiculo_id,
        placa: lastJsonMessage.placa,
        fecha_hora: lastJsonMessage.fecha_hora || new Date().toISOString()
      });
    } else if (lastJsonMessage.type === 'resguardo_alert') {
      dismissedAlertIdsRef.current.delete(Number(lastJsonMessage.alerta_id));
      if (lastJsonMessage.vehiculo_id) {
        const vId = Number(lastJsonMessage.vehiculo_id);
        setIgnitionNotice((curr) => (curr && Number(curr.vehiculo_id) === vId ? null : curr));
      }
      const isJam = lastJsonMessage.tipo === 'jammer';
      if (bellEnabled) {
        siren.playGentleAlertChime();
        if (checkIsNativeApp() || (typeof document !== 'undefined' && document.visibilityState !== 'visible')) {
          showSystemNotification(
            isJam
              ? `🟣 ¡POSIBLE JAMMER DETECTADO! (${lastJsonMessage.placa || 'UNIDAD'})`
              : `🟣 ¡MOVIMIENTO EN MODO RESGUARDO! (${lastJsonMessage.placa || 'UNIDAD'})`,
            lastJsonMessage.message || 'Evento crítico detectado en Modo Resguardo.',
            isJam ? `copai-jammer-${lastJsonMessage.vehiculo_id}` : `copai-resguardo-${lastJsonMessage.vehiculo_id}`
          );
        }
      }
      setActiveAlert({
        id: lastJsonMessage.alerta_id,
        vehiculo_id: lastJsonMessage.vehiculo_id,
        placa: lastJsonMessage.placa,
        conductor_nombre: lastJsonMessage.conductor,
        latitud: lastJsonMessage.latitud,
        longitud: lastJsonMessage.longitud,
        tipo: lastJsonMessage.tipo || 'movimiento_resguardo',
        message: lastJsonMessage.message,
        fecha_hora: lastJsonMessage.fecha_hora || new Date().toISOString()
      });
      emitLiveSync({ type: 'entity_updated', entity: 'alertas', empresa_id: lastJsonMessage.empresa_id });
    } else if (lastJsonMessage.type === 'alert_resolved') {
      applyAlertResolved(lastJsonMessage);
    } else if (lastJsonMessage.type === 'owner_activity_notice') {
      const noticeText = lastJsonMessage.message || lastJsonMessage.title || 'Actividad registrada por propietario de unidad.';
      setPushToast(noticeText);
      setTimeout(() => setPushToast(''), 6500);
      if (bellEnabled) {
        siren.playSoftActivityChime();
        if (checkIsNativeApp() || (typeof document !== 'undefined' && document.visibilityState !== 'visible')) {
          showSystemNotification(
            lastJsonMessage.title || `Actividad de Propietario (${lastJsonMessage.placa || 'Unidad'})`,
            noticeText,
            `copai-owner-activity-${lastJsonMessage.vehiculo_id || Date.now()}`
          );
        }
      }
      emitLiveSync({ type: 'entity_updated', entity: 'vehiculos', vehiculo_id: lastJsonMessage.vehiculo_id });
    }
  }, [lastJsonMessage]);

  useEffect(() => {
    return () => {
      siren.stop();
    };
  }, []);

  useEffect(() => {
    if (empresa?.nombre && empresa.id !== 0) {
      document.title = `${empresa.nombre} | Telematics GPS`;
    } else {
      document.title = 'COPAI';
    }
  }, [empresa]);

  const handleLogout = async () => {
    const activeTok = localStorage.getItem('token') || token;
    siren.stop();
    siren.setKeepAlive(false);
    const savedPushPref = localStorage.getItem('copai_push_enabled');
    const savedVapidKey = localStorage.getItem('copai_vapid_public_key');
    try {
      await unsubscribeUserFromPush(activeTok, { preservePreference: true });
    } catch {}
    localStorage.removeItem('token');
    localStorage.removeItem('usuario');
    localStorage.removeItem('empresa');
    localStorage.removeItem('last_empresa');
    localStorage.clear();
    if (savedPushPref !== null) {
      localStorage.setItem('copai_push_enabled', savedPushPref);
    }
    if (savedVapidKey !== null) {
      localStorage.setItem('copai_vapid_public_key', savedVapidKey);
    }
    localStorage.setItem('copai_push_server_synced', 'false');
    document.title = 'COPAI';
    navigate('/login', { replace: true });
  };

  const handleAlertClosed = () => {
    if (activeAlert?.id) {
      dismissedAlertIdsRef.current.add(`${Number(activeAlert.id)}:${activeAlert.fecha_hora || ''}`);
      // Minimizar a la barra persistente "En Seguimiento" hasta que se atienda oficialmente
      setTrackingAlert(activeAlert);
      setTrackingMuted(true);
    }
    siren.stop();
    setActiveAlert(null);
  };

  const handleTrackAlertOnMap = (alerta) => {
    if (alerta?.id) {
      dismissedAlertIdsRef.current.add(`${Number(alerta.id)}:${alerta.fecha_hora || ''}`);
      setTrackingAlert(alerta);
      setTrackingMuted(false);
    }
    // Al ir al mapa, pasar de sirena continua a un aviso suave inicial (y dejar control de sonido en la barra)
    siren.stop();
    if (getNotificationPermissionState() === 'granted') {
      siren.playSoftActivityChime();
    }
    setActiveAlert(null);
  };

  const handleToggleTrackingSound = () => {
    if (trackingMuted) {
      setTrackingMuted(false);
      if (trackingAlert?.tipo === 'panico') {
        siren.start();
      } else if (trackingAlert?.tipo === 'exceso_velocidad') {
        siren.playSoftActivityChime();
      } else {
        siren.playGentleAlertChime();
      }
    } else {
      setTrackingMuted(true);
      siren.stop();
    }
  };

  const handleReopenTrackedAlert = () => {
    if (!trackingAlert) return;
    setActiveAlert(trackingAlert);
  };
  
  const handleAlertAttended = () => {
    const resolved = activeAlert || trackingAlert;
    if (resolved?.id) {
      resolvedAlertIdsRef.current.add(Number(resolved.id));
      dismissedAlertIdsRef.current.add(`${Number(resolved.id)}:${resolved.fecha_hora || ''}`);
    }
    siren.stop();
    setActiveAlert(null);
    setTrackingAlert(null);
    setTrackingMuted(false);
    if (resolved) {
      clearVehicleAlertInAllFleetCaches(resolved.vehiculo_id, {
        keepSabotaje: false,
        keepPanico: false,
      });
      emitLiveSync({
        type: 'alert_resolved',
        alerta_id: resolved.id,
        vehiculo_id: resolved.vehiculo_id,
        alerta_tipo: resolved.tipo,
        has_pending_sabotaje: false,
        has_pending_panico: false
      });
    }
  };

  const isParticular = empresa?.tipo === 'particular';
  const roleLabel = isParticular
    ? 'Cliente Particular'
    : (usuario?.rol === 'superadmin'
        ? 'Superadmin'
        : usuario?.rol === 'distribuidor'
        ? 'Socio Distribuidor'
        : usuario?.rol === 'propietario'
        ? 'Propietario de Unidad'
        : (usuario?.rol === 'admin' ? 'Gerencia / Admin' : 'Operador de Despacho'));

  return (
    <div className="fixed inset-0 flex overflow-hidden bg-slate-950 md:bg-slate-100 overscroll-none">
      {/* Global Alert Modal */}
      {activeAlert && (
        <AlertaPanicoModal 
          alertData={activeAlert} 
          onClose={handleAlertClosed} 
          onAttended={handleAlertAttended}
          onTrackOnMap={handleTrackAlertOnMap}
        />
      )}

      {/* Sidebar Desktop */}
      <aside
        className={`${collapsed ? 'w-[72px]' : 'w-64'} bg-slate-900 text-white hidden md:flex flex-col transition-all duration-300 ease-in-out flex-shrink-0 z-50`}
      >
        {/* Logo & Corporate Identity Area */}
        <div className="h-16 flex items-center px-4 border-b border-slate-700/50 gap-3">
          {empresa?.logo_url ? (
            <img 
              src={getAssetUrl(empresa.logo_url)} 
              alt={empresa.nombre || 'Empresa'} 
              className="w-9 h-9 rounded-lg object-contain bg-white p-0.5 shadow flex-shrink-0"
              onError={(e) => { e.target.src = '/copai-symbol.png'; }}
            />
          ) : (
            <img 
              src="/copai-symbol.png" 
              alt="COPAI" 
              className="w-9 h-9 rounded-lg object-contain bg-white p-0.5 shadow flex-shrink-0"
            />
          )}
          {!collapsed && (
            <div className="overflow-hidden">
              <h1 className="text-sm font-bold leading-tight truncate text-white tracking-wide">
                {empresa?.nombre && (empresa.id !== 0 || usuario?.rol === 'distribuidor') ? empresa.nombre : 'COPAI'}
              </h1>
              <p className="text-[10px] text-slate-400 truncate flex items-center gap-1.5 mt-0.5">
                <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: primaryColor }} />
                <span>
                  {roleLabel}
                </span>
              </p>
            </div>
          )}
        </div>

        {/* Navigation */}
        <nav className="flex-1 py-4 px-2 space-y-1 overflow-y-auto">
          {(empresa?.tipo === 'particular' || usuario?.rol === 'propietario'
            ? [
                { to: '/monitoreo', icon: Map, label: 'Mapa en Vivo' },
                { to: '/vehiculos', icon: Car, label: 'Mis Vehículos' },
                { to: '/historial-rutas', icon: Route, label: 'Historial de Rutas' },
                { to: '/alertas', icon: AlertTriangle, label: 'Mis Alertas' },
              ]
            : NAV_ITEMS.filter(item => !item.roles || item.roles.includes(usuario.rol || 'operador'))
          ).map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              className={({ isActive }) =>
                `flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-all duration-200 group ${
                  isActive
                    ? 'text-white shadow-lg'
                    : 'text-slate-400 hover:text-white hover:bg-slate-800'
                }`
              }
              style={({ isActive }) => isActive ? { backgroundColor: primaryColor } : {}}
            >
              <item.icon size={20} className="flex-shrink-0" />
              {!collapsed && (
                <span className="truncate">
                  {usuario?.rol === 'distribuidor' && item.distributorLabel ? item.distributorLabel : item.label}
                </span>
              )}
            </NavLink>
          ))}
        </nav>

        {/* Collapse Toggle */}
        <div className="px-2 pb-2">
          <button
            onClick={() => setCollapsed(!collapsed)}
            className="w-full flex items-center justify-center gap-2 px-3 py-2 text-slate-400 hover:text-white hover:bg-slate-800 rounded-lg transition-colors text-sm"
          >
            {collapsed ? <ChevronRight size={18} /> : <><ChevronLeft size={18} /> <span>Colapsar</span></>}
          </button>
        </div>

        {/* Botón Instalar App en Celular si no está instalada */}
        {!isStandalone && (
          <div className="px-2 pb-2">
            <button
              onClick={() => setShowPrompt(true)}
              className="w-full flex items-center justify-center gap-2 px-3 py-2 bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-400 border border-emerald-500/30 rounded-lg transition-colors text-xs font-bold cursor-pointer"
              title="Instalar App Oficial en Celular (Android / iPhone)"
            >
              <Smartphone size={16} />
              {!collapsed && <span>Instalar App Móvil</span>}
            </button>
          </div>
        )}

        {/* User Info */}
        <div className="border-t border-slate-700/50 p-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => navigate('/perfil')}
              className={`flex items-center gap-3 flex-1 min-w-0 p-1.5 -m-1.5 rounded-lg transition-colors text-left cursor-pointer ${
                location.pathname === '/perfil' ? 'bg-slate-800 text-white' : 'hover:bg-slate-800/80'
              }`}
              title="Ver Mi Perfil y Cambiar Contraseña"
            >
              <div
                className="w-8 h-8 rounded-full flex items-center justify-center text-xs font-bold flex-shrink-0 text-white shadow"
                style={{ backgroundColor: primaryColor }}
              >
                {usuario.nombre?.charAt(0)?.toUpperCase() || 'U'}
              </div>
              {!collapsed && (
                <div className="flex-1 min-w-0">
                  <p className="text-xs font-medium truncate text-white">{usuario.nombre}</p>
                  <p className="text-[10px] text-slate-400 truncate">Mi Perfil • {usuario.rol}</p>
                </div>
              )}
            </button>
            <button
              onClick={handleLogout}
              className="p-1.5 text-slate-400 hover:text-red-400 hover:bg-slate-800 rounded transition-colors flex-shrink-0 cursor-pointer"
              title="Cerrar sesión"
            >
              <LogOut size={16} />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col h-full w-full overflow-hidden bg-slate-100">
        {/* Mobile Top Header (100% estático e inmóvil, respeta barra superior en Android sin tocar iOS) */}
        <header
          className="md:hidden bg-slate-950 text-white flex items-center justify-between px-3.5 border-b border-slate-800/80 flex-shrink-0 z-50 select-none touch-none"
          style={{
            height: 'calc(3.5rem + var(--android-safe-top, 0px))',
            paddingTop: 'var(--android-safe-top, 0px)',
            boxShadow: '0 -80px 0 80px #020617'
          }}
        >
          <div
            onClick={() => navigate('/dashboard')}
            className="flex items-center gap-2.5 overflow-hidden cursor-pointer"
          >
            {empresa?.logo_url ? (
              <img 
                src={getAssetUrl(empresa.logo_url)} 
                alt={empresa.nombre || 'Empresa'} 
                className="w-8 h-8 rounded-lg object-contain bg-white p-0.5 shadow flex-shrink-0"
                onError={(e) => { e.target.src = '/copai-symbol.png'; }}
              />
            ) : (
              <img 
                src="/copai-symbol.png" 
                alt="COPAI" 
                className="w-8 h-8 rounded-lg object-contain bg-white p-0.5 shadow flex-shrink-0"
              />
            )}
            <div className="overflow-hidden">
              <h1 className="text-xs font-black tracking-tight leading-tight truncate text-white">
                {empresa?.nombre && empresa.id !== 0 ? empresa.nombre : 'COPAI TELEMATICS'}
              </h1>
              <p className="text-[10px] text-slate-400 truncate flex items-center gap-1 mt-0.5">
                <span className="w-1.5 h-1.5 rounded-full flex-shrink-0" style={{ backgroundColor: primaryColor }} />
                <span className="truncate">{roleLabel}</span>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 flex-shrink-0">
            {(activeAlert || trackingAlert) && (() => {
              const liveA = activeAlert || trackingAlert;
              const isResg = liveA?.tipo === 'movimiento_resguardo' || liveA?.tipo === 'jammer';
              const chipCls =
                liveA?.tipo === 'sabotaje'
                  ? 'bg-orange-600 text-white'
                  : liveA?.tipo === 'exceso_velocidad'
                  ? 'bg-yellow-400 text-slate-950'
                  : isResg
                  ? 'bg-indigo-600 text-white'
                  : 'bg-red-600 text-white';
              const chipLabel =
                liveA?.tipo === 'sabotaje'
                  ? 'Sabotaje'
                  : liveA?.tipo === 'exceso_velocidad'
                  ? 'Velocidad'
                  : liveA?.tipo === 'jammer'
                  ? 'Jammer'
                  : liveA?.tipo === 'movimiento_resguardo'
                  ? 'Resguardo'
                  : '¡SOS!';
              return (
                <button
                  type="button"
                  onClick={() => trackingAlert && setActiveAlert(trackingAlert)}
                  className={`flex items-center gap-1 text-[10px] font-extrabold px-2 py-0.5 rounded-full animate-pulse shadow-xs cursor-pointer ${chipCls}`}
                  title="Alerta activa en seguimiento — Toca para atender"
                >
                  <AlertTriangle size={12} />
                  <span>{chipLabel}</span>
                </button>
              );
            })()}
            <button
              type="button"
              onClick={handleTogglePushNotifications}
              className={`p-2 rounded-lg transition-all cursor-pointer relative border ${
                pushPermission === 'granted'
                  ? 'bg-emerald-500/20 text-emerald-400 border-emerald-500/50 hover:bg-emerald-500/30 shadow-xs'
                  : 'bg-slate-800/90 text-slate-400 border-slate-700 hover:bg-slate-700 hover:text-slate-300'
              }`}
              title={
                pushPermission === 'granted'
                  ? 'Alertas ACTIVAS (Verde) • Toca para desactivar'
                  : 'Alertas DESACTIVADAS (Plomo) • Toca para activar'
              }
            >
              {pushPermission === 'granted' ? <BellRing size={15} /> : <Bell size={15} />}
              <span
                className={`absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full ${
                  pushPermission === 'granted' ? 'bg-emerald-400' : 'bg-slate-500'
                }`}
              />
            </button>
            {!isStandalone && !isNativeApp && (
              <button
                onClick={() => setShowPrompt(true)}
                className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 border border-white/10 text-[10px] font-bold text-emerald-400 transition-colors cursor-pointer"
                title="Instalar Aplicativo en el teléfono"
              >
                <Smartphone size={13} />
                <span>App</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => navigate('/perfil')}
              className={`p-2 rounded-lg transition-colors cursor-pointer ${
                location.pathname === '/perfil'
                  ? 'text-white shadow-sm'
                  : 'text-slate-300 hover:text-white hover:bg-slate-800'
              }`}
              style={location.pathname === '/perfil' ? { backgroundColor: primaryColor } : {}}
              title="Mi Perfil y Contraseña"
            >
              <User size={16} />
            </button>
            <button
              onClick={handleLogout}
              className="p-2 text-slate-400 hover:text-red-400 hover:bg-slate-800 rounded-lg transition-colors cursor-pointer"
              title="Cerrar sesión"
            >
              <LogOut size={16} />
            </button>
          </div>
        </header>

        {/* Barra Persistente "En Seguimiento" cuando el usuario pulsó Ver Mapa o "No fui yo" */}
        {trackingAlert && !activeAlert && (() => {
          const isTrackSabotage = trackingAlert.tipo === 'sabotaje';
          const isTrackCrash = trackingAlert.tipo === 'choque';
          const isTrackSpeed = trackingAlert.tipo === 'exceso_velocidad';
          const isTrackJammer = trackingAlert.tipo === 'jammer';
          const isTrackMov = trackingAlert.tipo === 'movimiento_resguardo';
          const isTrackUnauthIgn = trackingAlert.tipo === 'encendido_no_autorizado';
          const barColors = isTrackSabotage
            ? 'bg-orange-600 text-white'
            : isTrackCrash
            ? 'bg-fuchsia-600 text-white'
            : isTrackSpeed
            ? 'bg-yellow-400 text-slate-950'
            : (isTrackJammer || isTrackMov)
            ? 'bg-indigo-600 text-white'
            : 'bg-red-600 text-white';
          const subTextCls = isTrackSpeed ? 'text-slate-900/80' : 'text-white/85';
          const dotCls = isTrackSpeed ? 'bg-slate-950' : 'bg-white';
          const muteBtnCls = isTrackSpeed
            ? 'bg-slate-950/12 hover:bg-slate-950/20 text-slate-950'
            : 'bg-white/15 hover:bg-white/25 text-white';

          const handleQuickResolveTracking = async () => {
            if (!trackingAlert?.id) return;
            const resolved = trackingAlert;
            try {
              const activeTok = localStorage.getItem('token');
              await axios.put(
                `${API_BASE_URL}/api/alertas/${resolved.id}/atender`,
                {
                  estado: 'atendida',
                  observaciones_atencion: 'Seguimiento finalizado · Caso solucionado por el usuario'
                },
                { headers: { Authorization: `Bearer ${activeTok}` }, timeout: 8000 }
              );
              handleAlertAttended();
              setPushToast(`✅ Caso solucionado · ${resolved.placa || 'Unidad'} volvió a estado normal`);
              setTimeout(() => setPushToast(''), 3500);
            } catch {
              handleReopenTrackedAlert();
            }
          };

          return (
            <div
              className={`flex-shrink-0 z-40 px-3 py-1.5 flex items-center justify-between gap-2 shadow-md select-none ${barColors}`}
            >
              <button
                type="button"
                onClick={handleReopenTrackedAlert}
                className="flex items-center gap-2 min-w-0 flex-1 text-left cursor-pointer"
              >
                <span className={`w-2 h-2 rounded-full animate-ping flex-shrink-0 ${dotCls}`} />
                <div className="min-w-0">
                  <p className="text-[11px] sm:text-xs font-black uppercase tracking-wide truncate leading-tight">
                    En Seguimiento · {trackingAlert.placa || 'Unidad'} ·{' '}
                    {isTrackSabotage
                      ? 'Sabotaje'
                      : isTrackCrash
                      ? 'Posible Choque / Caída'
                      : isTrackSpeed
                      ? `Velocidad (${trackingAlert.velocidad || 0} km/h)`
                      : isTrackJammer
                      ? 'Posible Jammer'
                      : isTrackMov
                      ? 'Movimiento en Resguardo'
                      : isTrackUnauthIgn
                      ? 'Encendido no autorizado'
                      : 'Botón de Pánico SOS'}
                  </p>
                  <p className={`text-[10px] truncate leading-tight ${subTextCls}`}>
                    {isTrackUnauthIgn
                      ? 'Unidad marcada en rojo en el mapa — pulsa Solucionado al finalizar'
                      : 'Caso abierto en seguimiento — toca para ver detalle o cerrar'}
                  </p>
                </div>
              </button>
              <div className="flex items-center gap-1.5 flex-shrink-0">
                {!isTrackUnauthIgn && (
                  <button
                    type="button"
                    onClick={handleToggleTrackingSound}
                    className={`p-1.5 rounded-lg active:scale-95 transition-all cursor-pointer ${muteBtnCls}`}
                    title={trackingMuted ? 'Reactivar aviso sonoro' : 'Silenciar aviso sonoro'}
                  >
                    {trackingMuted ? <VolumeX size={15} /> : <Volume2 size={15} />}
                  </button>
                )}
                <button
                  type="button"
                  onClick={isTrackUnauthIgn ? handleQuickResolveTracking : handleReopenTrackedAlert}
                  className="px-2.5 py-1 rounded-lg bg-white text-slate-900 font-extrabold text-[11px] sm:text-xs shadow-xs active:scale-95 transition-all cursor-pointer"
                >
                  {isTrackUnauthIgn ? '✓ Solucionado' : 'Atender'}
                </button>
              </div>
            </div>
          );
        })()}

        {/* Contenido Principal acotado estrictamente entre el Header superior y el BottomNav inferior */}
        <main
          className="flex-1 min-h-0 w-full overflow-y-auto overflow-x-hidden relative bg-slate-100 overscroll-contain"
          style={{ WebkitOverflowScrolling: 'touch' }}
        >
          <Outlet />
        </main>

        {/* Barra de Navegación Inferior Móvil (Bottom Bar) */}
        <MobileBottomNav 
          usuario={usuario} 
          empresa={empresa} 
          activeAlertCount={(activeAlert || trackingAlert) ? 1 : 0}
          isIOS={isIOS}
          isStandalone={isStandalone}
          isNativeApp={isNativeApp}
          onOpenInstall={() => setShowPrompt(true)}
          onLogout={handleLogout}
        />
      </div>
      {/* Toast Compacto de Confirmación (siempre encima de <main> y sin interceptar toques) */}
      {pushToast && (
        <div className="fixed top-16 md:top-4 left-1/2 -translate-x-1/2 md:left-auto md:translate-x-0 md:right-5 z-[9980] pointer-events-none bg-slate-900/95 text-white border border-slate-700 px-3.5 py-1.5 rounded-full shadow-xl text-[11px] font-semibold flex items-center gap-2 max-w-[88vw] text-center animate-in fade-in">
          <span className="truncate">{pushToast}</span>
        </div>
      )}

      {/* Aviso Informativo de Exceso de Velocidad (encima de <main>, con aislamiento de toques) */}
      {speedNotice && !ignitionNotice && (
        <div
          onClick={(e) => e.stopPropagation()}
          onTouchStart={(e) => e.stopPropagation()}
          className="fixed top-16 md:top-4 left-4 right-4 md:left-auto md:right-5 z-[9985] bg-slate-900/95 backdrop-blur-md text-white border border-amber-400/70 px-3.5 py-2.5 rounded-2xl shadow-2xl md:w-[360px] flex items-center gap-3 animate-in fade-in"
        >
          <div className="w-9 h-9 rounded-xl bg-amber-400/20 text-amber-300 border border-amber-400/40 flex items-center justify-center flex-shrink-0">
            <Gauge size={18} />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-xs font-extrabold text-amber-300 leading-tight truncate">
              Exceso de velocidad · {speedNotice.placa || 'Unidad'}
            </p>
            <p className="text-[11px] text-slate-200 leading-snug mt-0.5 truncate">
              {speedNotice.conductor && speedNotice.conductor !== 'Sin conductor asignado'
                ? `${speedNotice.conductor} · `
                : ''}
              <strong className="text-white">{speedNotice.velocidad} km/h</strong>{' '}
              <span className="text-slate-400">(Lím. {speedNotice.limite} km/h)</span>
            </p>
          </div>
          <div className="flex items-center gap-1 flex-shrink-0">
            {speedNotice.vehiculo_id && (
              <button
                type="button"
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  const vid = speedNotice.vehiculo_id;
                  setSpeedNotice(null);
                  navigate(`/monitoreo?vehiculo=${vid}`);
                }}
                className="px-2.5 py-1.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 text-[11px] font-extrabold cursor-pointer active:scale-95 touch-manipulation"
              >
                Ver
              </button>
            )}
            <button
              type="button"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setSpeedNotice(null);
              }}
              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 cursor-pointer touch-manipulation"
              aria-label="Cerrar aviso de velocidad"
            >
              <X size={14} />
            </button>
          </div>
        </div>
      )}

      {/* Modal Centrado con Fondo Bloqueante de Modo Resguardo ("¿Fuiste tú?"): imposible tocar botones detrás en celular */}
      {ignitionNotice && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
          }}
          onPointerDown={(e) => e.stopPropagation()}
          onTouchStart={(e) => e.stopPropagation()}
          className="fixed inset-0 z-[9995] flex items-center justify-center bg-slate-950/65 backdrop-blur-[2px] px-4 select-none"
          style={{
            paddingTop: 'max(1rem, calc(0.75rem + var(--android-safe-top, 0px)))',
            paddingBottom: 'max(1rem, calc(0.75rem + var(--android-safe-bottom, 0px)))'
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[348px] sm:max-w-sm bg-slate-900 text-white border-2 border-indigo-400/80 p-5 rounded-2xl shadow-2xl animate-in fade-in"
          >
            <div className="flex items-start gap-3.5">
              <div className="w-11 h-11 rounded-xl bg-indigo-500/25 text-indigo-300 flex items-center justify-center flex-shrink-0 border border-indigo-400/40">
                <Shield size={22} />
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-[11px] font-extrabold uppercase tracking-wider text-indigo-300">
                  Modo Resguardo Activo
                </p>
                <h3 className="text-base font-black leading-tight text-white mt-0.5 truncate">
                  🔑 {ignitionNotice.placa} fue encendido
                </h3>
                <p className="text-xs text-slate-300 leading-relaxed mt-1">
                  ¿Fuiste tú quien encendió el vehículo?
                </p>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2.5 mt-5">
              <button
                type="button"
                disabled={ignitionActionBusy !== null}
                onClick={async (e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  if (ignitionActionBusy !== null) return;
                  const vId = ignitionNotice.vehiculo_id;
                  const placa = ignitionNotice.placa;
                  setIgnitionActionBusy('yes');
                  ignitionDismissedAtRef.current[Number(vId)] = Date.now();
                  siren.stop();
                  try {
                    const activeTok = localStorage.getItem('token');
                    await axios.put(
                      `${API_BASE_URL}/api/vehiculos/${vId}/resguardo`,
                      { activo: false },
                      { headers: { Authorization: `Bearer ${activeTok}` }, timeout: 6000 }
                    );
                    updateVehicleResguardoInAllFleetCaches(vId, { modo_resguardo: false });
                    emitLiveSync({ type: 'resguardo_updated', entity: 'vehiculos', vehiculo_id: vId, modo_resguardo: false });
                    setPushToast(`🔓 Sí fui yo · Modo Resguardo desactivado (${placa})`);
                    setTimeout(() => setPushToast(''), 3500);
                  } catch {
                    setPushToast(`⚠️ No se pudo desactivar el escudo ahora (${placa}). Intenta desde Mis Vehículos.`);
                    setTimeout(() => setPushToast(''), 4000);
                  } finally {
                    setIgnitionActionBusy(null);
                    setIgnitionNotice(null);
                  }
                }}
                className="py-3.5 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 active:bg-emerald-700 disabled:opacity-70 text-white text-sm font-extrabold cursor-pointer shadow-md touch-manipulation transition-colors"
              >
                {ignitionActionBusy === 'yes' ? 'Desactivando...' : '✅ Sí, fui yo'}
              </button>
              <button
                type="button"
                disabled={ignitionActionBusy !== null}
                onClick={async (e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  if (ignitionActionBusy !== null) return;
                  const vId = ignitionNotice.vehiculo_id;
                  const placa = ignitionNotice.placa;
                  setIgnitionActionBusy('no');
                  ignitionDismissedAtRef.current[Number(vId)] = Date.now();
                  siren.stop();
                  try {
                    const activeTok = localStorage.getItem('token');
                    const { data: created } = await axios.post(
                      `${API_BASE_URL}/api/vehiculos/${vId}/resguardo/no-fui-yo`,
                      {},
                      { headers: { Authorization: `Bearer ${activeTok}` }, timeout: 8000 }
                    );
                    if (created?.id) {
                      dismissedAlertIdsRef.current.add(`${Number(created.id)}:${created.fecha_hora || ''}`);
                      setTrackingAlert(created);
                      setTrackingMuted(true);
                      emitLiveSync({
                        type: 'resguardo_tracking_started',
                        entity: 'alertas',
                        vehiculo_id: vId,
                        alerta: created
                      });
                    }
                  } catch {}
                  setIgnitionActionBusy(null);
                  setIgnitionNotice(null);
                  navigate(`/monitoreo?vehiculo=${vId}`);
                  setPushToast(`🚨 Seguimiento activo en ROJO para ${placa} · Toca "Solucionado" al finalizar`);
                  setTimeout(() => setPushToast(''), 4500);
                }}
                className="py-3.5 px-3 rounded-xl bg-rose-600 hover:bg-rose-500 active:bg-rose-700 disabled:opacity-70 text-white text-sm font-extrabold cursor-pointer shadow-md touch-manipulation transition-colors"
              >
                {ignitionActionBusy === 'no' ? 'Activando...' : '🚨 No fui yo'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal de Instalación PWA */}
      <InstallPwaModal
        show={showPrompt}
        onClose={dismissPrompt}
        onInstall={isInstallable ? triggerInstall : null}
        isIOS={isIOS}
        isAndroid={isAndroid}
        companyName={empresa?.nombre || 'COPAI Telematics'}
        logoUrl={empresa?.logo_url ? getAssetUrl(empresa.logo_url) : '/copai-symbol.png'}
        primaryColor={primaryColor}
      />
    </div>
  );
}
