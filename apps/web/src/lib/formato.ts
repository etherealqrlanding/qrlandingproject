// Un solo formato de fecha y de montos en toda la app (antes convivían 2026-12-13 y 13/12/2026,
// "USD 12470" y "ARS 40,901,600").
export function fechaCorta(iso: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? '');
  return m ? `${m[3]}/${m[2]}/${m[1]}` : iso ?? '';
}

// ─── Montos ───────────────────────────────────────────────────────────────────────────────────────────────────────
// UN solo formato en todo el sitio (web, portal, panel; los mails y el voucher usan la copia de api/src/services/moneyFormat.ts):
// coma para los decimales y punto para los miles, en todos los idiomas. Antes convivían "USD 51.5" y "ARS 85.233" en la misma
// pantalla: el mismo punto significaba cosas distintas y se podía leer 515 dólares. Dos decimales cuando el monto no es entero
// ("USD 51,50"), ninguno cuando lo es ("USD 108", "ARS 85.233"). Implementado a mano (sin Intl): Intl no agrupa los miles de
// 4 cifras en es-AR ("1250") y el resultado dependía del navegador.
export function formatAmount(n: number | string | null | undefined): string {
  const x = Math.round(Number(n) * 100) / 100;
  if (!Number.isFinite(x)) return '0';
  const neg = x < 0;
  const [ent, dec] = Math.abs(x).toFixed(2).split('.');
  const miles = ent.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${neg ? '-' : ''}${miles}${dec === '00' ? '' : `,${dec}`}`;
}

/** "USD 51,50" · "USD 1.250" · "USD 1.250,50". */
export const usd = (n: number | string | null | undefined): string => `USD ${formatAmount(n)}`;
/** Pesos: siempre al peso entero ("ARS 85.233"), como se cobran. */
export const ars = (n: number | string | null | undefined): string => `ARS ${formatAmount(Math.round(Number(n)))}`;
/** Reales (PIX): "R$ 123,45". */
export const brl = (n: number | string | null | undefined): string => `R$ ${formatAmount(n)}`;

/** Porcentaje con coma decimal: "10%", "12,5%". */
export const pct = (n: number | string | null | undefined): string => {
  const x = Math.round(Number(n) * 10) / 10;
  return `${Number.isFinite(x) ? String(x).replace('.', ',') : '0'}%`;
};

/** Solo el número formateado, sin la moneda (para armar "USD {monto}" a mano). El idioma ya no cambia el formato. */
export function montoUsd(n: number | string, _lang?: string): string {
  return formatAmount(n);
}

/** Número de reserva para mostrar: "#1042". Si falta (datos viejos en caché), cae a un pedazo del código largo. */
export function numeroReserva(n: number | null | undefined, publicId?: string): string {
  if (n != null) return `#${n}`;
  return publicId ? publicId.slice(0, 8).toUpperCase() : '—';
}
