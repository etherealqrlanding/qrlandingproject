import { useEffect, useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';
import { dropdownPanel } from './nav/navStyles';
import { Popover, PopoverButton, PopoverPanel } from '@headlessui/react';

interface Props {
  from: string; // YYYY-MM-DD, '' = sin límite
  to: string;
  onChange: (from: string, to: string) => void;
  className?: string;
}

const DAYS = ['Lu', 'Ma', 'Mi', 'Ju', 'Vi', 'Sa', 'Do'];

function pad(n: number) { return String(n).padStart(2, '0'); }
function toIso(d: Date) { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
function fromIso(iso: string) { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d); }
function startOfMonth(d: Date) { return new Date(d.getFullYear(), d.getMonth(), 1); }
function addMonths(d: Date, n: number) { return new Date(d.getFullYear(), d.getMonth() + n, 1); }
function fmtShort(iso: string) { return fromIso(iso).toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: '2-digit' }); }

function preset(daysBack: number, daysBackEnd = 0) {
  const end = new Date(); end.setDate(end.getDate() - daysBackEnd);
  const start = new Date(); start.setDate(start.getDate() - daysBack);
  return { from: toIso(start), to: toIso(end) };
}
function thisMonth() {
  const now = new Date();
  return { from: toIso(startOfMonth(now)), to: toIso(now) };
}
function lastMonth() {
  const now = new Date();
  const start = addMonths(startOfMonth(now), -1);
  const end = new Date(now.getFullYear(), now.getMonth(), 0);
  return { from: toIso(start), to: toIso(end) };
}

const PRESETS: { label: string; get: () => { from: string; to: string } }[] = [
  { label: 'Hoy', get: () => preset(0) },
  { label: 'Ayer', get: () => preset(1, 1) },
  { label: 'Últimos 7 días', get: () => preset(6) },
  { label: 'Últimos 30 días', get: () => preset(29) },
  { label: 'Este mes', get: () => thisMonth() },
  { label: 'Mes pasado', get: () => lastMonth() },
];

// Celular: el calendario se abre CENTRADO en la pantalla (nunca anclado al botón, donde podía salirse por el borde).
function useEsChico(): boolean {
  const consulta = '(max-width: 767px)';
  const [chico, setChico] = useState(() => typeof window !== 'undefined' && window.matchMedia(consulta).matches);
  useEffect(() => {
    const m = window.matchMedia(consulta);
    const alCambiar = () => setChico(m.matches);
    m.addEventListener('change', alCambiar);
    return () => m.removeEventListener('change', alCambiar);
  }, []);
  return chico;
}

/**
 * Selector de rango de fechas con calendario visual (en vez de dos <input
 * type="date"> nativos) — el admin arma el rango a ojo o con un preset,
 * mucho más rápido para el uso diario que tipear/scrollear fechas a mano.
 */
export default function DateRangePicker({ from, to, onChange, className }: Props) {
  const chico = useEsChico();
  const [draftFrom, setDraftFrom] = useState(from);
  const [draftTo, setDraftTo] = useState(to);
  const [hover, setHover] = useState<string | null>(null);
  const [viewMonth, setViewMonth] = useState(() => startOfMonth(from ? fromIso(from) : new Date()));

  const label = !from && !to
    ? 'Rango de fechas'
    : from && to
      ? `${fmtShort(from)} – ${fmtShort(to)}`
      : from
        ? `Desde ${fmtShort(from)}`
        : `Hasta ${fmtShort(to)}`;

  function resetDraft() {
    setDraftFrom(from);
    setDraftTo(to);
    setViewMonth(startOfMonth(from ? fromIso(from) : new Date()));
  }

  function pickDay(iso: string) {
    if (!draftFrom || (draftFrom && draftTo)) {
      setDraftFrom(iso);
      setDraftTo('');
    } else if (iso < draftFrom) {
      setDraftTo(draftFrom);
      setDraftFrom(iso);
    } else {
      setDraftTo(iso);
    }
  }

  const { cells, monthLabel } = (() => {
    const y = viewMonth.getFullYear();
    const m = viewMonth.getMonth();
    const firstDow = (startOfMonth(viewMonth).getDay() + 6) % 7; // Lu=0
    const daysInMonth = new Date(y, m + 1, 0).getDate();
    const cellsArr: Array<string | null> = [
      ...Array<null>(firstDow).fill(null),
      ...Array.from({ length: daysInMonth }, (_, i) => `${y}-${pad(m + 1)}-${pad(i + 1)}`),
    ];
    const raw = new Date(y, m, 1).toLocaleDateString('es-AR', { month: 'long', year: 'numeric' });
    return { cells: cellsArr, monthLabel: raw.charAt(0).toUpperCase() + raw.slice(1) };
  })();

  const rangeEnd = draftTo || (draftFrom && hover && hover > draftFrom ? hover : null);
  const rangeStart = draftFrom;

  return (
    <Popover className={className}>
      {({ close }) => (
        <>
          <PopoverButton
            onClick={resetDraft}
            className={`input flex items-center justify-between gap-2 text-left text-sm ${(from || to) ? 'text-cream' : 'text-cream/40'}`}
          >
            <span className="truncate">{label}</span>
            <CalendarDays aria-hidden className="h-4 w-4 shrink-0 text-gold/70" strokeWidth={1.6} />
          </PopoverButton>

          {chico ? (
            <PopoverPanel
              transition
              portal
              onClick={(e) => { if (e.target === e.currentTarget) close(); }}
              className="fixed inset-0 z-[70] flex items-center justify-center bg-black/60 p-4 transition duration-150 data-[closed]:opacity-0"
            >
              <div className={`w-full max-w-[19rem] max-h-[calc(100dvh-2rem)] overflow-y-auto ${dropdownPanel} !p-3.5`}>
            <div className="flex flex-wrap gap-1.5 mb-3 pb-3 border-b border-gold/10">
              {PRESETS.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  onClick={() => { const r = p.get(); onChange(r.from, r.to); close(); }}
                  className="px-2.5 py-1 rounded-full border border-cream/15 bg-cream/[0.03] text-[11px] text-cream/65 hover:border-gold/45 hover:text-gold active:scale-95 transition"
                >
                  {p.label}
                </button>
              ))}
            </div>

            <div className="flex items-center justify-between mb-2">
              <button type="button" onClick={() => setViewMonth(addMonths(viewMonth, -1))}
                className="tap flex h-7 w-7 items-center justify-center rounded-lg border border-cream/15 text-cream/60 hover:border-gold/45 hover:text-gold active:scale-95 transition" aria-label="Mes anterior"><ChevronLeft className="h-4 w-4" strokeWidth={2} aria-hidden /></button>
              <span className="text-sm font-medium text-cream/90">{monthLabel}</span>
              <button type="button" onClick={() => setViewMonth(addMonths(viewMonth, 1))}
                className="tap flex h-7 w-7 items-center justify-center rounded-lg border border-cream/15 text-cream/60 hover:border-gold/45 hover:text-gold active:scale-95 transition" aria-label="Mes siguiente"><ChevronRight className="h-4 w-4" strokeWidth={2} aria-hidden /></button>
            </div>

            <div className="grid grid-cols-7 mb-0.5">
              {DAYS.map((d) => (
                <div key={d} className="text-center text-[10px] font-medium text-cream/30 py-0.5">{d}</div>
              ))}
            </div>

            <div className="grid grid-cols-7 gap-y-0.5" onMouseLeave={() => setHover(null)}>
              {cells.map((iso, idx) => {
                if (!iso) return <div key={idx} />;
                const isStart = iso === rangeStart;
                const isEnd = iso === draftTo;
                const isPreviewEnd = !draftTo && iso === rangeEnd && iso !== rangeStart;
                const inRange = !!rangeStart && !!rangeEnd && iso > rangeStart && iso < rangeEnd;
                const isToday = iso === toIso(new Date());
                const dayNum = Number(iso.slice(-2));

                let cls = 'relative flex items-center justify-center h-8 text-xs font-normal transition cursor-pointer ';
                if (isStart || isEnd || isPreviewEnd) cls += 'bg-gold text-ink font-semibold rounded-lg ';
                else if (inRange) cls += 'bg-gold/15 text-cream/90 ';
                else cls += 'text-cream/75 hover:bg-gold/15 rounded-lg ';
                if (isToday && !isStart && !isEnd && !isPreviewEnd) cls += 'ring-1 ring-inset ring-gold/40 rounded-lg ';

                return (
                  <button
                    key={iso}
                    type="button"
                    onClick={() => pickDay(iso)}
                    onMouseEnter={() => setHover(iso)}
                    className={cls}
                  >
                    {dayNum}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center justify-between mt-3 pt-3 border-t border-gold/10">
              <button
                type="button"
                onClick={() => { setDraftFrom(''); setDraftTo(''); onChange('', ''); close(); }}
                className="text-xs text-cream/40 hover:text-cream/70 transition"
              >
                Limpiar
              </button>
              <button
                type="button"
                disabled={!draftFrom}
                onClick={() => { onChange(draftFrom, draftTo || draftFrom); close(); }}
                className="btn-primary !px-3.5 !py-1.5 text-xs"
              >
                Aplicar
              </button>
            </div>
              </div>
            </PopoverPanel>
          ) : (
            <PopoverPanel
              transition
              anchor={{ to: 'bottom start', gap: 8, padding: 12 }}
              className={`z-50 w-[19rem] max-w-[calc(100vw-1.5rem)] !p-3.5 ${dropdownPanel}`}
            >
            <div className="flex flex-wrap gap-1.5 mb-3 pb-3 border-b border-gold/10">
              {PRESETS.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  onClick={() => { const r = p.get(); onChange(r.from, r.to); close(); }}
                  className="px-2.5 py-1 rounded-full border border-cream/15 bg-cream/[0.03] text-[11px] text-cream/65 hover:border-gold/45 hover:text-gold active:scale-95 transition"
                >
                  {p.label}
                </button>
              ))}
            </div>

            <div className="flex items-center justify-between mb-2">
              <button type="button" onClick={() => setViewMonth(addMonths(viewMonth, -1))}
                className="tap flex h-7 w-7 items-center justify-center rounded-lg border border-cream/15 text-cream/60 hover:border-gold/45 hover:text-gold active:scale-95 transition" aria-label="Mes anterior"><ChevronLeft className="h-4 w-4" strokeWidth={2} aria-hidden /></button>
              <span className="text-sm font-medium text-cream/90">{monthLabel}</span>
              <button type="button" onClick={() => setViewMonth(addMonths(viewMonth, 1))}
                className="tap flex h-7 w-7 items-center justify-center rounded-lg border border-cream/15 text-cream/60 hover:border-gold/45 hover:text-gold active:scale-95 transition" aria-label="Mes siguiente"><ChevronRight className="h-4 w-4" strokeWidth={2} aria-hidden /></button>
            </div>

            <div className="grid grid-cols-7 mb-0.5">
              {DAYS.map((d) => (
                <div key={d} className="text-center text-[10px] font-medium text-cream/30 py-0.5">{d}</div>
              ))}
            </div>

            <div className="grid grid-cols-7 gap-y-0.5" onMouseLeave={() => setHover(null)}>
              {cells.map((iso, idx) => {
                if (!iso) return <div key={idx} />;
                const isStart = iso === rangeStart;
                const isEnd = iso === draftTo;
                const isPreviewEnd = !draftTo && iso === rangeEnd && iso !== rangeStart;
                const inRange = !!rangeStart && !!rangeEnd && iso > rangeStart && iso < rangeEnd;
                const isToday = iso === toIso(new Date());
                const dayNum = Number(iso.slice(-2));

                let cls = 'relative flex items-center justify-center h-8 text-xs font-normal transition cursor-pointer ';
                if (isStart || isEnd || isPreviewEnd) cls += 'bg-gold text-ink font-semibold rounded-lg ';
                else if (inRange) cls += 'bg-gold/15 text-cream/90 ';
                else cls += 'text-cream/75 hover:bg-gold/15 rounded-lg ';
                if (isToday && !isStart && !isEnd && !isPreviewEnd) cls += 'ring-1 ring-inset ring-gold/40 rounded-lg ';

                return (
                  <button
                    key={iso}
                    type="button"
                    onClick={() => pickDay(iso)}
                    onMouseEnter={() => setHover(iso)}
                    className={cls}
                  >
                    {dayNum}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center justify-between mt-3 pt-3 border-t border-gold/10">
              <button
                type="button"
                onClick={() => { setDraftFrom(''); setDraftTo(''); onChange('', ''); close(); }}
                className="text-xs text-cream/40 hover:text-cream/70 transition"
              >
                Limpiar
              </button>
              <button
                type="button"
                disabled={!draftFrom}
                onClick={() => { onChange(draftFrom, draftTo || draftFrom); close(); }}
                className="btn-primary !px-3.5 !py-1.5 text-xs"
              >
                Aplicar
              </button>
            </div>
            </PopoverPanel>
          )}
        </>
      )}
    </Popover>
  );
}
