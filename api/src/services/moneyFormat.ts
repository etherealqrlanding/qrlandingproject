// Formato único de montos en mails, avisos del portal y voucher (copia de apps/web/src/lib/formato.ts: un test exige que den lo mismo).
// Coma para los decimales y punto para los miles, en todos los idiomas. Antes un mismo mail podía mostrar "USD 51.50" y "ARS 85.233":
// el punto significaba dos cosas distintas. Dos decimales cuando el monto no es entero ("USD 51,50"), ninguno cuando lo es.
export function formatAmount(n: number | string | null | undefined): string {
  const x = Math.round(Number(n) * 100) / 100;
  if (!Number.isFinite(x)) return '0';
  const neg = x < 0;
  const [ent, dec] = Math.abs(x).toFixed(2).split('.');
  const miles = ent.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${neg ? '-' : ''}${miles}${dec === '00' ? '' : `,${dec}`}`;
}

export const usd = (n: number | string | null | undefined): string => `USD ${formatAmount(n)}`;
/** Pesos: al peso entero, como se cobran. */
export const ars = (n: number | string | null | undefined): string => `ARS ${formatAmount(Math.round(Number(n)))}`;
export const brl = (n: number | string | null | undefined): string => `R$ ${formatAmount(n)}`;
