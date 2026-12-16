// Service worker mínimo, solo para que el teléfono ofrezca instalar la app (Tango QR: portal del
// recomendador y panel). NO guarda nada en caché ni funciona sin conexión a propósito: las ventas dependen del
// servidor y mostrar datos viejos sería peor que mostrar "sin conexión". Todo pasa directo a la red.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', () => { /* sin caché: el navegador resuelve el pedido normalmente */ });
