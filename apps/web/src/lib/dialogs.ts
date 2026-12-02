import type { ReactNode } from 'react';

// Servicio único de carteles (confirmaciones y avisos). Reemplaza a window.confirm / window.alert: cualquier
// parte de la app lo puede llamar sin montar nada, y todos los carteles se ven igual (ver DialogHost).
//   if (!(await confirmDialog('¿Eliminar esta imagen?'))) return;
//   notify('✓ Listo');   notifyError(err.message);

export type DialogTone = 'danger' | 'info' | 'success' | 'error';

export interface ConfirmOptions {
  title?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  /** Acción destructiva (botón rojo). Si no se indica, se deduce del texto (eliminar, quitar, cancelar…). */
  danger?: boolean;
}

export type DialogItem =
  | { kind: 'confirm'; message: ReactNode; opts: ConfirmOptions; resolve: (ok: boolean) => void }
  | { kind: 'notice'; message: ReactNode; tone: DialogTone; title?: string; resolve: () => void };

let enqueue: ((item: DialogItem) => void) | null = null;
const pending: DialogItem[] = [];

/** Lo usa DialogHost al montarse. Si ya había carteles pedidos antes de montarse, los entrega. */
export function registerDialogHost(fn: (item: DialogItem) => void): () => void {
  enqueue = fn;
  while (pending.length > 0) fn(pending.shift()!);
  return () => { if (enqueue === fn) enqueue = null; };
}

function push(item: DialogItem) {
  if (enqueue) enqueue(item); else pending.push(item);
}

export function confirmDialog(message: ReactNode, opts: ConfirmOptions = {}): Promise<boolean> {
  return new Promise((resolve) => push({ kind: 'confirm', message, opts, resolve }));
}

/** Aviso con un solo botón. El tono se deduce del texto si no se indica: ✓ = éxito, "Error…/No se pudo…" = error. */
export function notify(message: ReactNode, opts: { tone?: DialogTone; title?: string } = {}): Promise<void> {
  const text = typeof message === 'string' ? message : '';
  const tone: DialogTone = opts.tone ?? (/^✓/.test(text) ? 'success' : /^(Error|No se pudo)/i.test(text) ? 'error' : 'info');
  const clean = typeof message === 'string' ? message.replace(/^✓\s*/, '') : message;
  return new Promise((resolve) => push({ kind: 'notice', message: clean, tone, title: opts.title, resolve: () => resolve() }));
}

export const notifyError = (message: ReactNode, title?: string) => notify(message, { tone: 'error', title });
