import { X } from 'lucide-react';
import BackClose from './BackClose';
interface Props {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}

/**
 * Hoja deslizable desde abajo para el botón "Más" de los bottom nav de mobile
 * (cliente público y admin) — mismo chrome (backdrop, panel, header con cierre),
 * cada nav le pasa su propio contenido.
 */
export default function MoreSheet({ title, onClose, children }: Readonly<Props>) {
  return (
    <div
      className="fixed inset-0 z-50 bg-ink/70 backdrop-blur-sm animate-modal-backdrop"
      onClick={onClose}
    >
      <BackClose onClose={onClose} />
      <div
        className="absolute bottom-0 inset-x-0 rounded-t-3xl border-t border-gold/25 bg-ink-soft shadow-[0_-20px_40px_-20px_rgba(0,0,0,0.8)] animate-sheet-up"
        style={{ paddingBottom: 'calc(env(safe-area-inset-bottom, 0px) + 0.75rem)' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mx-auto mt-2.5 h-1 w-10 rounded-full bg-cream/15" aria-hidden />
        <div className="flex items-center justify-between px-5 pt-3 pb-2">
          <p className="text-sm font-semibold uppercase tracking-[0.3em] text-gold-soft">{title}</p>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="h-9 w-9 flex items-center justify-center rounded-xl border border-cream/15 text-cream/60 hover:text-cream active:scale-95 active:bg-gold/10"
          >
            <X className="h-4 w-4" strokeWidth={2} aria-hidden />
          </button>
        </div>
        <div className="max-h-[70vh] overflow-y-auto overscroll-contain">{children}</div>
      </div>
    </div>
  );
}
