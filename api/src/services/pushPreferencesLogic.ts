// Preferencias de los avisos push: qué tipos de aviso recibe cada persona y su horario de "no molestar".
// Lógica pura (sin base ni configuración), con tests en tests/pushPreferences.test.ts.
//
// Reglas:
//  - Sin preferencias guardadas: todo prendido y sin horario de no molestar.
//  - "No molestar" se mide en hora de Buenos Aires (el negocio entero trabaja en esa hora). Un horario que cruza la
//    medianoche (22:00 → 08:00) vale para la noche. Lo que se silencia NO se manda después: el aviso igual queda en
//    la campanita del portal.
//  - Las alertas [URGENTE] de pago del admin suenan aunque esté en "no molestar" (un pago a reconciliar no espera).

export type PushAudience = 'seller' | 'admin';

export interface PushCategory { key: string; label: string; description: string }

export const SELLER_CATEGORIES: PushCategory[] = [
  { key: 'ventas', label: 'Ventas y reservas nuevas', description: 'Una venta confirmada o una reserva nueva para cobrar.' },
  { key: 'cobros', label: 'Cobros y vencimientos', description: 'Una reserva en efectivo por caducar o que ya caducó.' },
  { key: 'cambios', label: 'Cambios en tus reservas', description: 'Lo que modifica, carga o cancela el equipo, y las ampliaciones.' },
  { key: 'liquidaciones', label: 'Liquidaciones y rendiciones', description: 'Cuando registramos una rendición o te liquidamos incentivos.' },
  { key: 'otros', label: 'Otros avisos', description: 'Cualquier otra novedad del portal.' },
];

export const ADMIN_CATEGORIES: PushCategory[] = [
  { key: 'ventas', label: 'Ventas y reservas', description: 'Una venta pagada o una reserva en efectivo nueva.' },
  { key: 'cancelaciones', label: 'Cancelaciones', description: 'Cuando un recomendador cancela una reserva.' },
  { key: 'alertas', label: 'Alertas', description: 'Pagos a reconciliar (urgentes) y mails que no llegaron.' },
];

export function categoriesFor(audience: PushAudience): PushCategory[] {
  return audience === 'seller' ? SELLER_CATEGORIES : ADMIN_CATEGORIES;
}

/** A qué categoría pertenece cada tipo de aviso del recomendador. */
export function sellerCategory(type: string): string {
  switch (type) {
    case 'order_paid':
    case 'cash_booking_pending':
      return 'ventas';
    case 'order_expiring':
    case 'order_expired':
      return 'cobros';
    case 'order_created_by_admin':
    case 'cash_addon_created_by_admin':
    case 'order_modified_by_admin':
    case 'order_changed_by_admin':
    case 'order_cancelled':
    case 'addon_closed':
      return 'cambios';
    case 'net_settled':
    case 'commission_paid':
      return 'liquidaciones';
    default:
      return 'otros';
  }
}

export function adminCategory(kind: string): string {
  switch (kind) {
    case 'order_paid':
    case 'cash_booking':
      return 'ventas';
    case 'order_cancelled':
      return 'cancelaciones';
    default:
      return 'alertas';
  }
}

export interface QuietHours { enabled: boolean; from: string; to: string }
export interface PushPreferences { categories: Record<string, boolean>; quiet: QuietHours }

export const DEFAULT_PREFERENCES: PushPreferences = { categories: {}, quiet: { enabled: false, from: '22:00', to: '08:00' } };

const HHMM = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;
const minutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/** Hora de Buenos Aires de un instante, en minutos desde la medianoche. */
export function minutesInBuenosAires(now: Date): number {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Argentina/Buenos_Aires', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now);
  const h = Number(parts.find((p) => p.type === 'hour')?.value ?? '0');
  const m = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
  return h * 60 + m;
}

export function isQuietNow(now: Date, quiet: QuietHours): boolean {
  if (!quiet.enabled || !HHMM.test(quiet.from) || !HHMM.test(quiet.to)) return false;
  const from = minutes(quiet.from), to = minutes(quiet.to);
  if (from === to) return false; // sin ventana
  const cur = minutesInBuenosAires(now);
  return from < to ? cur >= from && cur < to : cur >= from || cur < to;
}

export type PushDecision = 'send' | 'category_off' | 'quiet';

export function decidePush(
  prefs: PushPreferences, category: string, now: Date, opts: { bypassQuiet?: boolean } = {},
): PushDecision {
  if (prefs.categories[category] === false) return 'category_off';
  if (!opts.bypassQuiet && isQuietNow(now, prefs.quiet)) return 'quiet';
  return 'send';
}

/** Valida y normaliza lo que manda la pantalla. null si viene mal. */
export function parsePreferences(input: unknown, audience: PushAudience): PushPreferences | null {
  if (!input || typeof input !== 'object') return null;
  const o = input as { categories?: unknown; quiet?: unknown };
  const known = new Set(categoriesFor(audience).map((c) => c.key));
  const categories: Record<string, boolean> = {};
  if (o.categories != null) {
    if (typeof o.categories !== 'object' || Array.isArray(o.categories)) return null;
    for (const [k, v] of Object.entries(o.categories as Record<string, unknown>)) {
      if (!known.has(k) || typeof v !== 'boolean') return null;
      categories[k] = v;
    }
  }
  const q = o.quiet as { enabled?: unknown; from?: unknown; to?: unknown } | undefined;
  if (!q || typeof q.enabled !== 'boolean' || typeof q.from !== 'string' || typeof q.to !== 'string') return null;
  if (!HHMM.test(q.from) || !HHMM.test(q.to)) return null;
  return { categories, quiet: { enabled: q.enabled, from: q.from, to: q.to } };
}
