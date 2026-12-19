// Textos de los avisos push (el cartel que aparece en el celular) y reglas chicas del envío. Lógica pura, sin base ni
// configuración, con tests en tests/pushLogic.test.ts.
//
// Los textos son CORTOS y SIN DATOS DEL CLIENTE a propósito (ni nombres ni montos): el cartel pasa por los servidores
// de Apple y Google. El detalle se ve al abrir la app. Lo único que lleva es el número de reserva (#1042), que es
// solo una etiqueta (ver negocio.md).

export interface PushMessage {
  title: string;
  body: string;
  /** Pantalla de la app que se abre al tocar el aviso. */
  url: string;
  /** Avisos con la misma etiqueta se reemplazan entre sí en vez de apilarse. */
  tag: string;
}

const conNumero = (texto: string, orderNumber: number | null | undefined) =>
  orderNumber != null ? `${texto} · Reserva #${orderNumber}` : texto;

/** Aviso al recomendador a partir del tipo de su notificación en el portal. */
export function sellerPush(type: string, orderNumber: number | null | undefined, orderPublicId?: string | null): PushMessage | null {
  const detalle = orderPublicId ? `/seller/ventas?highlight=${encodeURIComponent(orderPublicId)}` : '/seller/notificaciones';
  switch (type) {
    case 'order_paid':
      return { title: '¡Nueva venta confirmada!', body: conNumero('Se confirmó una venta de tu alias', orderNumber), url: detalle, tag: `orden-${orderPublicId ?? 'venta'}` };
    case 'cash_booking_pending':
      return { title: '💵 Nueva reserva para cobrar', body: conNumero('Coordiná el cobro y marcala como cobrada', orderNumber), url: detalle, tag: `orden-${orderPublicId ?? 'reserva'}` };
    case 'order_created_by_admin':
      return { title: '💵 El equipo te cargó una reserva', body: conNumero('Revisala en tus ventas', orderNumber), url: detalle, tag: `orden-${orderPublicId ?? 'reserva'}` };
    case 'cash_addon_created_by_admin':
      return { title: '💵 Ampliación pendiente de cobro', body: conNumero('Coordiná el cobro de la ampliación', orderNumber), url: detalle, tag: `orden-${orderPublicId ?? 'ampliacion'}` };
    case 'order_modified_by_admin':
    case 'order_changed_by_admin':
      return { title: '✎ Se modificó una venta tuya', body: conNumero('El equipo cambió la reserva', orderNumber), url: detalle, tag: `orden-${orderPublicId ?? 'cambio'}` };
    case 'order_expiring':
      return { title: '⏳ Reserva por caducar', body: conNumero('Quedan pocas horas para marcar el cobro', orderNumber), url: detalle, tag: `orden-${orderPublicId ?? 'caducando'}` };
    case 'order_expired':
      return { title: '⏰ Reserva caducada', body: conNumero('No se marcó el cobro a tiempo', orderNumber), url: detalle, tag: `orden-${orderPublicId ?? 'caducada'}` };
    case 'order_cancelled':
      return { title: 'Reserva cancelada', body: conNumero('Se canceló una reserva tuya', orderNumber), url: detalle, tag: `orden-${orderPublicId ?? 'cancelada'}` };
    case 'addon_closed':
      return { title: 'Ampliación anulada', body: conNumero('Una ampliación pendiente se anuló', orderNumber), url: detalle, tag: `orden-${orderPublicId ?? 'ampliacion'}` };
    case 'net_settled':
      return { title: 'Rendición registrada', body: 'Registramos una rendición de tu neto en efectivo', url: '/seller/liquidaciones', tag: 'liquidacion' };
    case 'commission_paid':
      return { title: 'Liquidación procesada', body: 'Te liquidamos incentivos: mirá tu historial', url: '/seller/liquidaciones', tag: 'liquidacion' };
    default:
      // Cualquier otro aviso del portal también llega, pero genérico (nunca con el texto del aviso).
      return { title: 'Tenés un aviso nuevo', body: conNumero('Entrá para verlo', orderNumber), url: detalle, tag: 'aviso' };
  }
}

export type AdminPushKind = 'order_paid' | 'cash_booking' | 'order_cancelled' | 'urgent_alert' | 'email_undelivered';

/** Aviso al admin. */
export function adminPush(kind: AdminPushKind, orderNumber: number | null | undefined, orderPublicId?: string | null): PushMessage {
  const detalle = orderPublicId ? `/admin/orders/${encodeURIComponent(orderPublicId)}` : '/admin/orders';
  switch (kind) {
    case 'order_paid':
      return { title: 'Venta pagada', body: conNumero('Se confirmó el pago de una reserva', orderNumber), url: detalle, tag: `orden-${orderPublicId ?? 'pagada'}` };
    case 'cash_booking':
      return { title: 'Nueva reserva en efectivo', body: conNumero('Quedó pendiente de cobro', orderNumber), url: detalle, tag: `orden-${orderPublicId ?? 'efectivo'}` };
    case 'order_cancelled':
      return { title: 'Reserva cancelada', body: conNumero('Un recomendador canceló una reserva', orderNumber), url: detalle, tag: `orden-${orderPublicId ?? 'cancelada'}` };
    case 'email_undelivered':
      return { title: '✉️ Un mail no llegó', body: conNumero('Revisá la reserva y avisale al cliente por WhatsApp', orderNumber), url: detalle, tag: `mail-${orderPublicId ?? 'sin-reserva'}` };
    case 'urgent_alert':
      return { title: '🚨 [URGENTE] Revisá un pago', body: 'Hay un pago para reconciliar. Mirá el mail de alerta.', url: '/admin/orders', tag: 'urgente' };
  }
}

/** El servicio de push avisa con 404 o 410 que esa suscripción ya no existe (app desinstalada, permiso quitado). */
export function isSubscriptionGone(statusCode: number | undefined): boolean {
  return statusCode === 404 || statusCode === 410;
}

/** Formato que guarda el navegador (PushSubscription.toJSON()) → los tres datos que necesitamos. null si viene mal. */
export function parseSubscription(input: unknown): { endpoint: string; p256dh: string; auth: string } | null {
  if (!input || typeof input !== 'object') return null;
  const o = input as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
  const endpoint = typeof o.endpoint === 'string' ? o.endpoint : '';
  const p256dh = typeof o.keys?.p256dh === 'string' ? o.keys.p256dh : '';
  const auth = typeof o.keys?.auth === 'string' ? o.keys.auth : '';
  if (endpoint.length > 2000 || !p256dh || !auth || !isKnownPushService(endpoint)) return null;
  return { endpoint, p256dh, auth };
}

// Solo servicios de push conocidos (Google/FCM, Apple, Mozilla, Microsoft), siempre por https. Así nadie puede registrar
// una dirección propia o interna para que el servidor le haga pedidos.
const PUSH_HOSTS_EXACTOS = new Set(['fcm.googleapis.com', 'android.googleapis.com']);
const PUSH_HOSTS_SUFIJO = ['.push.services.mozilla.com', '.push.apple.com', '.notify.windows.com'];
export function isKnownPushService(endpoint: string): boolean {
  let url: URL;
  try { url = new URL(endpoint); } catch { return false; }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return false;
  const host = url.hostname.toLowerCase();
  return PUSH_HOSTS_EXACTOS.has(host) || PUSH_HOSTS_SUFIJO.some((suf) => host.endsWith(suf)) || host === 'web.push.apple.com';
}
