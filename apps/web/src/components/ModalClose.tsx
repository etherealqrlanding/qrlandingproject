import { X } from 'lucide-react';

/** La X de cerrar de toda ventana emergente (07/12, pedido de Agus: todas la tienen, igual en todas).
 *  Va como primer hijo de un panel con `relative`. Usa la misma función que el "atrás" del celular. */
export default function ModalClose({ onClose, disabled = false }: Readonly<{ onClose: () => unknown; disabled?: boolean }>) {
  return (
    <button
      type="button"
      onClick={() => { onClose(); }}
      disabled={disabled}
      aria-label="Cerrar"
      className="absolute right-3 top-3 z-10 flex h-9 w-9 items-center justify-center rounded-xl border border-cream/15 bg-ink/60 text-cream/70 hover:text-cream active:scale-95 transition disabled:opacity-40"
    >
      <X className="h-4 w-4" strokeWidth={2} aria-hidden />
    </button>
  );
}
