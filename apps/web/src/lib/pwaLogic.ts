// Lógica pura de la instalación como app (PWA) del portal del recomendador y del panel de administración.
// Sin DOM: se testea con node:test (apps/web/tests/pwaLogic.test.ts).

export type PwaApp = 'seller' | 'admin';
export type PwaPlatform = 'ios-safari' | 'ios-chrome' | 'ios-other' | 'android' | 'other';

export const PWA_APPS: Record<PwaApp, { manifest: string; title: string }> = {
  seller: { manifest: '/manifest-seller.json', title: 'Tango QR' },
  admin: { manifest: '/manifest-admin.json', title: 'Tango Admin' },
};

/** iPhone/iPad (incluido el iPad que se presenta como Mac: tiene pantalla táctil) o Android. */
export function detectPlatform(userAgent: string, maxTouchPoints = 0): PwaPlatform {
  const ua = userAgent || '';
  const isIos = /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && maxTouchPoints > 1);
  if (isIos) {
    // Chrome y Edge en iPhone (desde iOS 16.4) también agregan a la pantalla de inicio, desde su botón Compartir.
    if (/CriOS|EdgiOS/i.test(ua)) return 'ios-chrome';
    // Firefox y las vistas internas de WhatsApp, Instagram, Facebook, etc. no pueden: hay que abrir otro navegador.
    return /FxiOS|OPiOS|FBAN|FBAV|Instagram|Line\//i.test(ua) ? 'ios-other' : 'ios-safari';
  }
  if (/Android/i.test(ua)) return 'android';
  return 'other';
}

const DISMISS_DAYS = 30;

/** Si el cartel de instalación se cerró hace menos de DISMISS_DAYS días, no se vuelve a mostrar. */
export function isDismissed(dismissedAtMs: number | null, nowMs: number): boolean {
  if (dismissedAtMs == null || Number.isNaN(dismissedAtMs)) return false;
  return nowMs - dismissedAtMs < DISMISS_DAYS * 24 * 3600 * 1000;
}

/**
 * Qué mostrar: nada si ya está instalada o se cerró hace poco; en Android/Chrome, el botón (cuando el navegador
 * avisó que se puede instalar); en iPhone, los pasos a mano (no existe un aviso nativo); en computadora, nada.
 */
export function installMode(args: {
  platform: PwaPlatform; standalone: boolean; hasPrompt: boolean; dismissed: boolean;
}): 'none' | 'prompt' | 'ios-steps' | 'ios-chrome-steps' | 'ios-open-safari' {
  if (args.standalone || args.dismissed) return 'none';
  if (args.platform === 'ios-safari') return 'ios-steps';
  if (args.platform === 'ios-chrome') return 'ios-chrome-steps';
  if (args.platform === 'ios-other') return 'ios-open-safari';
  if (args.platform === 'android' && args.hasPrompt) return 'prompt';
  return 'none';
}
