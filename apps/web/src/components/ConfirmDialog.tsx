import { useEffect, useState } from 'react';
import { CircleAlert, CircleCheck, Info, TriangleAlert, type LucideIcon } from 'lucide-react';
import Spinner from './Spinner';
import BackClose from './BackClose';
import ModalClose from './ModalClose';

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  /** Cuerpo del cartel. Puede ser texto o JSX (lista de consecuencias, etc.). */
  message: React.ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  /** Estilo rojo de acción destructiva (default true). */
  danger?: boolean;
  /** Tono del cartel: define ícono y colores. Si se indica, tiene prioridad sobre `danger`. */
  tone?: 'danger' | 'info' | 'success' | 'error';
  /** Sin botón de cancelar (avisos con un solo "Entendido"). */
  hideCancel?: boolean;
  /**
   * Si se define, el usuario debe escribir exactamente este texto para habilitar el botón.
   * Pensado para borrados irreversibles (ej: el nombre del recurso o "ELIMINAR").
   */
  requireText?: string;
  /** Muestra spinner y deshabilita los botones mientras se procesa. */
  loading?: boolean;
  /** Deshabilita el botón de confirmar por una condición del que lo usa (ej. falta escribir un motivo). */
  confirmDisabled?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export default function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = 'Eliminar',
  cancelLabel = 'Cancelar',
  danger = true,
  tone: toneProp,
  hideCancel = false,
  requireText,
  loading = false,
  confirmDisabled: externalDisabled = false,
  onConfirm,
  onCancel,
}: Readonly<ConfirmDialogProps>) {
  const [typed, setTyped] = useState('');

  // Reseteamos el texto cada vez que se abre/cierra para no arrastrar valores viejos.
  useEffect(() => {
    if (!open) setTyped('');
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !loading) onCancel(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, loading, onCancel]);

  if (!open) return null;

  const textOk = !requireText || typed.trim() === requireText.trim();
  const confirmDisabled = loading || !textOk || externalDisabled;
  const tone = toneProp ?? (danger ? 'danger' : 'info');
  const TONES: Record<string, { Icon: LucideIcon; box: string; border: string; destructive: boolean }> = {
    danger: { Icon: TriangleAlert, box: 'border-bordeaux-light/50 bg-bordeaux-light/10 text-bordeaux-light', border: 'border-bordeaux-light/30', destructive: true },
    error: { Icon: CircleAlert, box: 'border-bordeaux-light/50 bg-bordeaux-light/10 text-bordeaux-light', border: 'border-bordeaux-light/30', destructive: false },
    success: { Icon: CircleCheck, box: 'border-emerald-400/40 bg-emerald-400/10 text-emerald-300', border: 'border-emerald-400/25', destructive: false },
    info: { Icon: Info, box: 'border-gold/45 bg-gold/10 text-gold', border: 'border-gold/25', destructive: false },
  };
  const t = TONES[tone];

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 backdrop-blur-sm p-4 animate-modal-backdrop"
      onClick={() => { if (!loading) onCancel(); }}
    >
      <BackClose onClose={() => { if (loading) return false; onCancel(); }} />
      <div
        role="alertdialog"
        aria-modal="true"
        aria-label={title}
        className={`relative w-full max-w-md rounded-2xl border ${t.border} bg-ink-soft shadow-2xl shadow-black/60 ring-1 ring-inset ring-white/[0.04] animate-modal-panel`}
        onClick={(e) => e.stopPropagation()}
      >
        <ModalClose onClose={onCancel} disabled={loading} />
        <div className="p-5 sm:p-6">
          <div className="flex items-start gap-3.5">
            <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border ${t.box}`} aria-hidden>
              <t.Icon className="h-5 w-5" strokeWidth={1.9} />
            </span>
            <div className="min-w-0 pt-0.5 pr-8">
              <h2 className="font-display text-xl text-cream leading-tight">{title}</h2>
              <div className="mt-1.5 text-sm text-cream/70 leading-relaxed space-y-2">{message}</div>
            </div>
          </div>

          {requireText && (
            <label className="mt-4 block">
              <span className="block text-xs font-medium text-cream/60 mb-1">
                Para confirmar, escribí <span className="font-mono text-cream/80">{requireText}</span>
              </span>
              <input
                type="text"
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                disabled={loading}
                autoFocus
                className="input"
                placeholder={requireText}
              />
            </label>
          )}
        </div>

        <div className="flex gap-2 border-t border-white/5 px-5 py-3.5 sm:px-6 sm:justify-end">
          {!hideCancel && (
            <button type="button" onClick={onCancel} disabled={loading} className="btn-ghost flex-1 sm:flex-none">
              {cancelLabel}
            </button>
          )}
          <button
            type="button"
            onClick={onConfirm}
            disabled={confirmDisabled}
            autoFocus={!requireText}
            className={`${t.destructive
              ? 'inline-flex items-center justify-center gap-1.5 rounded-xl px-5 py-2.5 text-sm font-semibold text-cream transition duration-150 bg-gradient-to-b from-bordeaux-light to-bordeaux shadow-[inset_0_1px_0_rgba(255,255,255,0.2),0_6px_16px_-8px_rgba(178,58,46,0.8)] hover:brightness-110 active:scale-[0.97] focus:outline-none focus:ring-2 focus:ring-bordeaux-light/50'
              : 'btn-primary'} flex-1 sm:flex-none disabled:opacity-40 disabled:cursor-not-allowed`}
          >
            {loading && <Spinner size="sm" className="mr-2" />}
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
