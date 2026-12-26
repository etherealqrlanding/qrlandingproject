// Presentación al pasajero (migr. 088): qué dice el cartel que ve quien escanea el QR de un recomendador.
// Lógica pura (sin base ni config) para que el servidor y el panel validen igual. El texto en sí vive en i18n de la web.
export const WELCOME_MODES = ['neutro', 'hotel', 'conserje'] as const;
export type WelcomeMode = (typeof WELCOME_MODES)[number];
export const PUBLIC_NAME_MAX = 40;

export function isWelcomeMode(v: unknown): v is WelcomeMode {
  return typeof v === 'string' && (WELCOME_MODES as readonly string[]).includes(v);
}

/** Nombre visible limpio (espacios colapsados) o null si queda vacío. */
export function cleanPublicName(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const s = v.replace(/\s+/g, ' ').trim();
  return s === '' ? null : s;
}

/**
 * Qué viaja al público. Neutro y conserje NUNCA mandan el nombre (en conserje no se nombra al hotel; en neutro no se afirma
 * nada), así un nombre cargado de antes no puede filtrarse. Un modo desconocido se trata como neutro.
 */
export function publicWelcome(modeRaw: unknown, publicNameRaw: unknown): { welcome_mode: WelcomeMode; public_name: string | null } {
  const mode: WelcomeMode = isWelcomeMode(modeRaw) ? modeRaw : 'neutro';
  const name = cleanPublicName(publicNameRaw);
  // Hotel sin nombre no puede afirmar nada: cae a neutro en vez de mostrar un hueco.
  if (mode === 'hotel' && name) return { welcome_mode: 'hotel', public_name: name.slice(0, PUBLIC_NAME_MAX) };
  if (mode === 'conserje') return { welcome_mode: 'conserje', public_name: null };
  return { welcome_mode: 'neutro', public_name: null };
}

/**
 * Cómo se nombra al recomendador en los mails al PASAJERO. Usa la misma regla que el cartel del QR: el nombre visible solo en
 * modo Hotel. Nunca el nombre interno (`sellers.name`, por ejemplo "Hotel Carsson - Habitaciones").
 */
export function passengerSellerLabel(modeRaw: unknown, publicNameRaw: unknown): string {
  const w = publicWelcome(modeRaw, publicNameRaw);
  if (w.public_name) return w.public_name;
  return w.welcome_mode === 'conserje' ? 'tu conserje' : 'tu recomendador';
}

/** Error de validación del alta/edición, o null si está bien. */
export function welcomeInputError(mode: WelcomeMode, publicName: string | null): string | null {
  if (publicName && publicName.length > PUBLIC_NAME_MAX) return `El nombre que ve el pasajero admite hasta ${PUBLIC_NAME_MAX} caracteres.`;
  if (mode === 'hotel' && !publicName) return 'Para presentar como Hotel hace falta el nombre que ve el pasajero (por ejemplo "Hotel Carsson").';
  return null;
}
