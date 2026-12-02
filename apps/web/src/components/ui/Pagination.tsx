import { ChevronLeft, ChevronRight } from 'lucide-react';

/** Paginación "Anterior / Siguiente" con botones fantasma e íconos. `page` arranca en 0. */
export default function Pagination({ page, totalPages, onChange }: Readonly<{ page: number; totalPages: number; onChange: (p: number) => void }>) {
  if (totalPages <= 1) return null;
  return (
    <div className="flex items-center gap-2">
      <button type="button" onClick={() => onChange(page - 1)} disabled={page === 0} className="btn-ghost !px-3 !py-1.5 text-xs">
        <ChevronLeft className="h-3.5 w-3.5" strokeWidth={2} aria-hidden /> Anterior
      </button>
      <span className="text-xs text-cream/50 tabular-nums">{page + 1} / {totalPages}</span>
      <button type="button" onClick={() => onChange(page + 1)} disabled={page + 1 >= totalPages} className="btn-ghost !px-3 !py-1.5 text-xs">
        Siguiente <ChevronRight className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
      </button>
    </div>
  );
}
