// Cartelito de confirmación ("Orden archivada"). No bloquea ni pide tocar nada: aparece arriba al centro,
// se va solo y se puede cerrar. Lo usa toda acción que cambia algo (guardar, eliminar, archivar, confirmar un
// cobro…), para que quien recién conoce la herramienta sepa que salió bien, qué más pasó y cómo seguir.
// Los errores NO van acá: se muestran junto al formulario (role="alert") o con notify().
//   toast('Orden archivada');
//   toast('Orden archivada', { detail: 'Queda en el Archivo; la podés restaurar.', action: { label: 'Ver archivo', to: '/admin/orders/archivo' } });

export type ToastTone = 'success' | 'info';

export interface ToastOptions {
  tone?: ToastTone;
  /** Segunda línea: qué más pasó (a quién se avisó, qué cambia) o qué conviene hacer ahora. */
  detail?: string;
  /** Botón para seguir: lleva a otra pantalla del panel o del portal. */
  action?: { label: string; to: string };
}

export interface ToastItem { id: number; message: string; tone: ToastTone; detail?: string; action?: { label: string; to: string } }

let deliver: ((t: ToastItem) => void) | null = null;
const pending: ToastItem[] = [];
let nextId = 1;

export function registerToastHost(fn: (t: ToastItem) => void): () => void {
  deliver = fn;
  while (pending.length > 0) fn(pending.shift()!);
  return () => { if (deliver === fn) deliver = null; };
}

export function toast(message: string, opts: ToastTone | ToastOptions = {}): void {
  const o: ToastOptions = typeof opts === 'string' ? { tone: opts } : opts;
  const item: ToastItem = { id: nextId++, message, tone: o.tone ?? 'success', detail: o.detail, action: o.action };
  if (deliver) deliver(item); else pending.push(item);
}

/**
 * Cuánto queda a la vista: lo que se tarda en leerlo (~15 caracteres por segundo) más un margen, entre 3,5 y 10 s.
 * Con un botón para seguir, al menos 7 s, para alcanzar a tocarlo.
 */
export function toastDuration(message: string, detail = '', hasAction = false): number {
  const leer = Math.round(((message.length + detail.length) / 15) * 1000) + 1500;
  return Math.min(10_000, Math.max(hasAction ? 7000 : 3500, leer));
}
