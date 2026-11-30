// Textos de pago que se adaptan a los medios online prendidos (admin → Medios de pago) y a lo
// que permite la cuenta. Puro (sin React) para poder testearlo.

export interface OnlineFlags { cardOn: boolean; pixOn: boolean }

/**
 * Clave i18n de una variante de texto según los medios online disponibles:
 *   tarjeta + PIX → `${base}_card`, solo tarjeta → `${base}_card_only`,
 *   solo PIX → `${base}_pix_only`, ninguno (solo pago manual) → `${base}_cash_only`.
 */
export function payKey(base: string, { cardOn, pixOn }: OnlineFlags): string {
  if (cardOn && pixOn) return `${base}_card`;
  if (cardOn) return `${base}_card_only`;
  if (pixOn) return `${base}_pix_only`;
  return `${base}_cash_only`;
}

/**
 * "Dinero en cuenta" es propio de Mercado Pago: cuando la tarjeta la cobra Payway se usa la
 * variante del texto que no lo promete.
 */
export function cardTextKey(key: string, cardPrimary: string | null | undefined): string {
  return cardPrimary === 'payway' ? `${key}_noaccount` : key;
}

type Translate = (key: string, opts?: Record<string, unknown>) => string;

/** Paso 3 de "Cómo reservar": nombra solo los medios que de verdad se van a poder usar. */
export function howToBookStep3(t: Translate, lang: string, flags: OnlineFlags, cash: boolean): string {
  if (!flags.cardOn && !flags.pixOn) return t('product.how_to_book_step3_cash_only');
  const names: string[] = [];
  if (flags.cardOn) names.push(t('payment_methods.name_card'));
  if (flags.pixOn) names.push('PIX');
  if (cash) names.push(t('payment_methods.name_cash'));
  const methods = new Intl.ListFormat(lang, { style: 'long', type: 'disjunction' }).format(names);
  return t('product.how_to_book_step3_pay', { methods });
}
