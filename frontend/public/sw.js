// ==============================================================================
// Service Worker Oficial de COPAI Telematics GPS & PWA Multi-Tenant
// Gestión de Cache Inteligente, Soporte Standalone y Notificaciones Push
// ==============================================================================

const CACHE_NAME = 'copai-pwa-v6';

// 1. Instalación del Service Worker
self.addEventListener('install', (event) => {
  self.skipWaiting();
});

// 2. Activación y limpieza
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))
      );
    }).then(() => self.clients.claim())
  );
});

// 3. Notificaciones Push en Segundo Plano (Exceso de Velocidad, Botón de Pánico, Sabotaje)
self.addEventListener('push', (event) => {
  let data = {
    title: '🚨 ALERTA - Copai GPS',
    body: 'Notificación de telemetría y seguridad vehicular.',
    icon: '/copai-symbol.png',
    badge: '/copai-symbol.png',
    url: '/monitoreo'
  };

  if (event.data) {
    try {
      data = { ...data, ...event.data.json() };
    } catch (e) {
      data.body = event.data.text();
    }
  }

  const tagLower = String(data.tag || '').toLowerCase();
  const isSosEmergency = tagLower.includes('copai-panic');
  const isSoftNotice =
    tagLower.includes('copai-owner-') ||
    tagLower.includes('copai-motor-') ||
    tagLower.includes('speed') ||
    tagLower.includes('copai-test') ||
    tagLower.includes('copai-ios-verify') ||
    tagLower.includes('copai-resguardo-ign');

  const baseOptions = {
    body: data.body,
    icon: data.icon || '/copai-symbol.png',
    badge: data.badge || '/copai-symbol.png',
    silent: false, // Sonido de notificación nativo del teléfono (Android e iOS)
    tag: `${data.tag || 'copai-vehicle-alert'}-${Date.now()}`,
    data: {
      url: data.url || '/monitoreo',
      tag: data.tag || ''
    }
  };

  // Opciones extendidas solo si el navegador las soporta (iOS Safari no soporta actions/vibrate y
  // rechazar showNotification 3 veces provoca que Apple revoque la suscripción push del iPhone)
  const richOptions = { ...baseOptions };
  try {
    if (typeof Notification !== 'undefined' && Notification.prototype) {
      if ('renotify' in Notification.prototype) richOptions.renotify = true;
      if ('requireInteraction' in Notification.prototype) {
        richOptions.requireInteraction = isSosEmergency;
      }
      if ('vibrate' in Notification.prototype) {
        richOptions.vibrate =
          data.vibrate ||
          (isSosEmergency
            ? [600, 150, 600, 150, 800, 150, 1000]
            : isSoftNotice
              ? [100, 50, 100]
              : [180, 90, 180]);
      }
      if ('actions' in Notification.prototype) {
        richOptions.actions = [
          {
            action: 'open',
            title: isSosEmergency ? '🚨 Abrir y Atender SOS' : isSoftNotice ? '📍 Ver en Mapa' : '📍 Ver Alerta'
          }
        ];
      }
    }
  } catch (e) {}

  // Apple APNs exige que showNotification SIEMPRE se resuelva en el evento push;
  // garantizamos fallback mínimo y aislamos postMessage para que jamás falle waitUntil.
  const showPromise = self.registration
    .showNotification(data.title, richOptions)
    .catch(() => self.registration.showNotification(data.title, {
      body: data.body,
      icon: '/copai-symbol.png',
      data: baseOptions.data
    }));

  const notifyClientsPromise = clients
    .matchAll({ type: 'window', includeUncontrolled: true })
    .then((windowClients) => {
      for (const client of windowClients) {
        try {
          client.postMessage({
            type: 'COPAI_PUSH_RECEIVED',
            title: data.title,
            body: data.body,
            tag: data.tag || '',
            url: data.url || '/monitoreo'
          });
        } catch (e) {}
      }
    })
    .catch(() => {});

  event.waitUntil(Promise.all([showPromise, notifyClientsPromise]));
});

// 4. Clic en la Notificación (Lleva al usuario directo a la unidad en el mapa)
self.addEventListener('notificationclick', (event) => {
  event.notification.close();

  const targetUrl = event.notification.data?.url || '/monitoreo';
  const targetTag = event.notification.data?.tag || '';
  const isResguardoIgn = targetUrl.includes('resguardo_ign=') || targetTag.includes('copai-resguardo-ign');

  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windowClients) => {
      for (const client of windowClients) {
        if ('focus' in client) {
          if (client.url.includes(self.location.origin)) {
            try {
              client.postMessage({ type: 'COPAI_NOTIFICATION_CLICK', url: targetUrl, tag: targetTag });
            } catch (e) {}
            client.navigate(targetUrl);
            return client.focus();
          }
        }
      }
      if (clients.openWindow) {
        const isSoft =
          isResguardoIgn ||
          targetTag.toLowerCase().includes('copai-owner-') ||
          targetTag.toLowerCase().includes('copai-motor-') ||
          targetTag.toLowerCase().includes('speed') ||
          targetTag.toLowerCase().includes('copai-test') ||
          targetTag.toLowerCase().includes('copai-ios-verify');
        if (isSoft) {
          return clients.openWindow(targetUrl);
        }
        const sep = targetUrl.includes('?') ? '&' : '?';
        return clients.openWindow(`${targetUrl}${sep}alerta=1`);
      }
    })
  );
});
