import { useEffect, useState } from 'react';
import { QrCode } from 'lucide-react';
import DateRangePicker from '../DateRangePicker';
import IconBox from '../ui/IconBox';
import { sellerApi, type SellerApiError } from '../../lib/sellerApi';
import { SCAN_PERIODS, escaneos, firstPickable, lastDays, rangeLabel, scanPeriod, type QrScans } from '../../lib/sellerQrScans';

const chip = (on: boolean) => `rounded-full border px-3 py-1.5 text-xs transition ${on
  ? 'border-gold/60 bg-gold/15 text-gold'
  : 'border-cream/15 text-cream/60 hover:border-gold/40 hover:text-cream'}`;

/** Cuántas veces escanearon su QR: muestra movimiento aunque todavía no haya ventas. `refresh` vuelve a pedir el dato. */
export default function QrScansCard({ refresh }: Readonly<{ refresh: unknown }>) {
  const [data, setData] = useState<QrScans | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Abre en 7 días: "Hoy" muchas veces está en cero.
  const [days, setDays] = useState<number>(7);
  // Día o rango elegido en el calendario: mientras esté, manda sobre los botones.
  const [range, setRange] = useState<{ from: string; to: string } | null>(null);
  const [active, setActive] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    setError(null);
    sellerApi.qrScans()
      .then((d) => { if (!cancelled) setData(d); })
      .catch((err) => { if (!cancelled) setError((err as SellerApiError).message); });
    return () => { cancelled = true; };
  }, [refresh]);

  if (!data) {
    return error
      ? <div role="alert" className="mb-4 md:mb-7 rounded-xl border border-bordeaux-light/40 bg-bordeaux-deep/20 p-3 text-sm text-cream/90">No pudimos cargar los escaneos de tu QR. {error}</div>
      : <div className="mb-4 md:mb-7 h-40 rounded-2xl bg-ink-soft/50 animate-pulse" />;
  }

  const { from, to } = range ?? lastDays(data, days);
  const p = scanPeriod(data, from, to);
  const today = data.days[data.days.length - 1].day;
  const single = p.length === 1;
  const max = Math.max(1, ...p.bars.map((b) => b.scans));
  const elegido = active === null ? null : p.bars[active];

  return (
    <section aria-label="Escaneos de tu QR" className="mb-4 md:mb-7 rounded-2xl border border-gold/15 bg-gradient-to-b from-ink-soft/70 to-ink-soft/30 p-3.5 md:p-5">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
        <div className="flex items-center gap-2.5">
          <IconBox icon={QrCode} size="sm" />
          <p className="text-[11px] font-medium uppercase tracking-wider text-cream/60">Escaneos de tu QR</p>
        </div>
        <div role="group" aria-label="Período" className="flex flex-wrap gap-1.5">
          {SCAN_PERIODS.map((o) => (
            <button
              key={o.days}
              type="button"
              aria-pressed={!range && days === o.days}
              onClick={() => { setDays(o.days); setRange(null); setActive(null); }}
              className={chip(!range && days === o.days)}
            >
              {o.label}
            </button>
          ))}
          <DateRangePicker
            from={range?.from ?? ''}
            to={range?.to ?? ''}
            min={firstPickable(data)}
            max={today}
            hidePresets
            hint="Tocá un día para ver solo ese, o dos para ver un período."
            trigger={{ label: range ? rangeLabel(range.from, range.to) : 'Elegir días', className: `inline-flex items-center gap-1.5 ${chip(range !== null)}` }}
            onChange={(f, t) => { setRange(f ? { from: f, to: t } : null); setActive(null); }}
          />
        </div>
      </div>

      <div className={!single ? 'mt-3 sm:flex sm:items-end sm:gap-8' : 'mt-3'}>
        <div className="sm:w-52 sm:shrink-0" aria-live="polite">
          <p className="font-display text-4xl md:text-5xl text-gold leading-tight">{p.total}</p>
          {p.comparison && <p className="mt-0.5 text-xs md:text-sm text-cream/60">{p.comparison}</p>}
          {p.total === 0 && !p.comparison && (
            <p className="mt-0.5 text-xs md:text-sm text-cream/60">{single && to === today ? 'Todavía nadie escaneó tu QR hoy' : range ? 'Sin escaneos en esos días' : 'Todavía no hay escaneos'}</p>
          )}
          {p.countedFrom && <p className="mt-0.5 text-xs text-cream/45">Contamos desde el {p.countedFrom}</p>}
        </div>

        {!single && (
          <div className="mt-4 sm:mt-0 min-w-0 flex-1">
            {/* La columna entera es sensible al dedo y al mouse, no solo la barra. */}
            <div className="flex h-20 items-stretch gap-0.5 border-b border-cream/15" aria-hidden onPointerLeave={() => setActive(null)}>
              {p.bars.map((b, i) => (
                <div key={b.from} className="flex min-w-0 flex-1 items-end justify-center" onPointerEnter={() => setActive(i)} onPointerDown={() => setActive(i)}>
                  {b.counted && (
                    <div
                      className={`w-full max-w-[24px] rounded-t transition-colors ${b.scans === 0 ? 'bg-cream/15' : active === i ? 'bg-gold-soft' : 'bg-gold/75'}`}
                      style={{ height: b.scans === 0 ? 2 : `${Math.max(6, (b.scans / max) * 100)}%` }}
                    />
                  )}
                </div>
              ))}
            </div>
            <div className="mt-1.5 flex justify-between gap-2 text-[11px] text-cream/45" aria-hidden>
              <span>{rangeLabel(from, from)}</span>
              {elegido && <span className="text-cream/80">{rangeLabel(elegido.from, elegido.to)} · {elegido.counted ? escaneos(elegido.scans) : 'sin datos'}</span>}
              <span>{to === today ? 'Hoy' : rangeLabel(to, to)}</span>
            </div>
            <table className="sr-only">
              <caption>Detalle de escaneos</caption>
              <tbody>
                {p.bars.filter((b) => b.counted).map((b) => <tr key={b.from}><th scope="row">{rangeLabel(b.from, b.to)}</th><td>{escaneos(b.scans)}</td></tr>)}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}
