// Service worker de Tango QR (portal del recomendador y panel). Dos cosas:
//  1) lo mínimo para que el teléfono ofrezca instalar la app. NO guarda nada en caché ni funciona sin conexión a
//     propósito: las ventas dependen del servidor y mostrar datos viejos sería peor que mostrar "sin conexión".
//  2) recibir los avisos push (venta nueva, cobro, cambios…) y abrir la app en la pantalla correcta al tocarlos.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', () => { /* sin caché: el navegador resuelve el pedido normalmente */ });

self.addEventListener('push', (event) => {
  let msg = { title: 'Tango QR', body: 'Tenés un aviso nuevo', url: '/', tag: 'aviso' };
  try { if (event.data) msg = { ...msg, ...event.data.json() }; } catch { /* texto inválido: se muestra el genérico */ }
  event.waitUntil(self.registration.showNotification(msg.title, {
    body: msg.body,
    icon: '/icon-192.png',
    badge: '/favicon-64.png',
    tag: msg.tag,        // el mismo tag reemplaza el aviso anterior en vez de apilar
    renotify: true,
    data: { url: msg.url },
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL((event.notification.data && event.notification.data.url) || '/', self.location.origin).href;
  event.waitUntil((async () => {
    const abiertas = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    // Si la app ya está abierta, se la trae al frente y se la lleva a la pantalla del aviso.
    for (const c of abiertas) {
      if (new URL(c.url).origin === self.location.origin && 'focus' in c) {
        await c.focus();
        if ('navigate' in c) { try { await c.navigate(url); } catch { /* sin permiso: queda donde estaba */ } }
        return;
      }
    }
    await self.clients.openWindow(url);
  })());
});
