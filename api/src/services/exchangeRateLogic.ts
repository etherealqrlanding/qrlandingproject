// Lógica pura del tipo de cambio (sin base, para poder testearla en exchangeRateLogic.test.ts).
//
// - Al CLIENTE se le cobra con el dólar efectivo: en modo auto, el oficial de dolarapi.com + el
//   markup del admin; en modo manual, lo que el admin cargó.
// - La COMISIÓN del recomendador se convierte con el dólar SIN markup (migr. 064): el markup es
//   ganancia de la plataforma y no se reparte. En modo manual no hay markup: es el mismo valor.

const round2 = (n: number): number => Math.round(n * 100) / 100;

export interface RatePayload {
  rate?: number;
  mode?: 'auto' | 'manual';
  raw_rate?: number;
  markup_percent?: number;
}

/** Dólar efectivo a partir del oficial y el % de markup. */
export function applyMarkup(rawRate: number, markupPercent: number): number {
  return round2(rawRate * (1 + markupPercent / 100));
}

/** Dólar para la comisión: el crudo de dolarapi en modo auto; si no, el efectivo. null si no hay ninguno válido. */
export function baseRateFromPayload(p: RatePayload | null | undefined): number | null {
  if (p?.mode === 'auto' && typeof p.raw_rate === 'number' && p.raw_rate > 0) return p.raw_rate;
  return typeof p?.rate === 'number' && p.rate > 0 ? p.rate : null;
}

/** Dólar efectivo recalculado al cambiar el markup: solo en modo auto y con un crudo conocido. */
export function rateAfterMarkupChange(p: RatePayload | null | undefined, newPercent: number): number {
  return p?.mode === 'auto' && p.raw_rate != null ? applyMarkup(p.raw_rate, newPercent) : p?.rate ?? 0;
}

export function convertUsdToArs(amountUsd: number, rate: number): number {
  return round2(amountUsd * rate);
}
