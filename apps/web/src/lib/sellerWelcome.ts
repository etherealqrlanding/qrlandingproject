// Qué muestra el cartel que ve el pasajero al escanear el QR de un recomendador (migr. 088).
// Puro y sin React: lo usan el cartel público y la vista previa del panel, y lo testea tests/sellerWelcome.test.ts.
export type WelcomeMode = 'neutro' | 'hotel' | 'conserje';
export const WELCOME_MODES: { value: WelcomeMode; label: string; hint: string }[] = [
  { value: 'neutro', label: 'Neutro', hint: 'No afirma quién recomienda. Para freelances, taxistas y cuando no sabemos si el hotel avala.' },
  { value: 'hotel', label: 'Hotel', hint: 'El hotel avala: el mensaje lo nombra (una sola vez).' },
  { value: 'conserje', label: 'Conserje', hint: 'Lo recomienda la persona por su cuenta. No nombra al hotel.' },
];
export const PUBLIC_NAME_MAX = 40;

export interface WelcomeView {
  /** Clave i18n de la etiqueta de arriba; null = no hay etiqueta de "Recomendado por…" (neutro). */
  badgeKey: string | null;
  messageKey: string;
  /** Solo en hotel viaja el nombre. */
  name: string | null;
}

export function welcomeView(modeRaw: string | null | undefined, publicName: string | null | undefined): WelcomeView {
  const name = (publicName ?? '').replace(/\s+/g, ' ').trim();
  if (modeRaw === 'hotel' && name) return { badgeKey: 'seller_welcome.badge_hotel', messageKey: 'seller_welcome.message.hotel', name };
  if (modeRaw === 'conserje') return { badgeKey: 'seller_welcome.badge_conserje', messageKey: 'seller_welcome.message.conserje', name: null };
  return { badgeKey: null, messageKey: 'seller_welcome.message.neutro', name: null };
}
