import { useCallback, useEffect, useState } from 'react';
import ConfirmDialog from './ConfirmDialog';
import { registerDialogHost, type DialogItem } from '../lib/dialogs';

const DANGER_WORDS = /elimin|quitar|borrar|cancelar|reintegr|anular/i;

const TITLES = { error: 'No se pudo completar', success: 'Listo', info: 'Aviso', danger: 'Confirmar acción' } as const;

// Un solo lugar donde se dibujan TODOS los carteles de la app (confirmaciones y avisos). Va montado una vez
// en main.tsx. Si se piden varios seguidos, se muestran de a uno.
export default function DialogHost() {
  const [queue, setQueue] = useState<DialogItem[]>([]);
  useEffect(() => registerDialogHost((item) => setQueue((q) => [...q, item])), []);

  const current = queue[0];
  const close = useCallback((ok: boolean) => {
    if (!current) return;
    if (current.kind === 'confirm') current.resolve(ok); else current.resolve();
    setQueue((q) => q.slice(1));
  }, [current]);

  if (!current) return null;

  const body = typeof current.message === 'string'
    ? <p className="whitespace-pre-line">{current.message}</p>
    : current.message;

  if (current.kind === 'notice') {
    return (
      <ConfirmDialog
        open
        tone={current.tone}
        title={current.title ?? TITLES[current.tone === 'error' ? 'error' : current.tone === 'success' ? 'success' : 'info']}
        message={body}
        confirmLabel="Entendido"
        hideCancel
        onConfirm={() => close(true)}
        onCancel={() => close(true)}
      />
    );
  }

  const text = typeof current.message === 'string' ? current.message : '';
  const danger = current.opts.danger ?? DANGER_WORDS.test(text);
  return (
    <ConfirmDialog
      open
      tone={danger ? 'danger' : 'info'}
      title={current.opts.title ?? TITLES.danger}
      message={body}
      confirmLabel={current.opts.confirmLabel ?? (/elimin/i.test(text) ? 'Eliminar' : danger ? 'Sí, continuar' : 'Confirmar')}
      cancelLabel={current.opts.cancelLabel ?? 'Cancelar'}
      onConfirm={() => close(true)}
      onCancel={() => close(false)}
    />
  );
}
