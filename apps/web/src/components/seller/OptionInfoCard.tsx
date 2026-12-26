import { useState, type KeyboardEvent } from 'react';
import type { ProductOption } from '../../types/api';
import MenuBlock from '../MenuBlock';
import FadeImg from '../FadeImg';
import Collapse from '../Collapse';
import { fmtArs, useExchangeRate } from '../../lib/useExchangeRate';
import { ArrowRight, Bus, ChevronDown, ChevronRight, Clock3, Drama, Sparkles, UtensilsCrossed } from 'lucide-react';
import { revealCard } from '../../lib/scrollToTarget';
import { usd, pct } from '../../lib/formato';

const DAY = ['', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];

interface Props {
  option: ProductOption;
  productAvailableDays: number[];
  productChildrenAgeLabel: string | null;
  // Comisión EFECTIVA para tu perfil en este producto (base + ajuste, o su override
  // puntual) -- undefined mientras carga o si no se pudo resolver, no se muestra nada.
  commissionPercent?: number;
  // El % vale para las ventas online; en efectivo la ganancia es lo cobrado menos el neto.
  sellsCash?: boolean;
  onBook?: () => void;
  // Tarjeta elegida (borde dorado) y aviso de que se tocó: el padre la marca y esta se lleva arriba de la pantalla.
  selected?: boolean;
  onSelect?: () => void;
  // La casa a la que pertenece el servicio: su logo (o, si no tiene, una foto) y su nombre van al lado del título,
  // para que el recomendador asocie cada servicio con su casa.
  houseName?: string | null;
  houseImage?: string | null;
  houseImageIsLogo?: boolean;
  // Acordeón (Catálogo): con onToggle, la tarjeta cerrada muestra logo, nombre, precios e incentivo, y el resto se
  // despliega al tocarla. Sin onToggle (cargar una reserva) queda siempre completa.
  open?: boolean;
  onToggle?: () => void;
}

export function OptionInfoCard({ option, productAvailableDays, productChildrenAgeLabel, commissionPercent, sellsCash, onBook, selected = false, onSelect, houseName, houseImage, houseImageIsLogo = false, open = true, onToggle }: Props) {
  const hasTimes = option.pickup_window_es || option.dinner_time_es || option.show_time_es;
  const showChildPrice = option.price_child_usd != null;
  const [menuOpen, setMenuOpen] = useState(false);
  const rate = useExchangeRate();
  // Mismo redondeo que la tarjeta pública (ProductCard): pesos enteros.
  const adultArs = rate != null ? Math.round(Number(option.price_adult_usd) * rate) : null;
  const childArs = rate != null && option.price_child_usd != null ? Math.round(Number(option.price_child_usd) * rate) : null;

  const details = (
    <>
      {/* Badges */}
      {(option.has_dinner || option.transfer_mode !== 'none') && (
        <div className="flex flex-wrap gap-1.5">
          {option.has_dinner && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs border border-amber-400/30 bg-amber-400/10 text-amber-300 font-medium">
              <UtensilsCrossed className="h-3 w-3" strokeWidth={2} aria-hidden /> Cena incluida
            </span>
          )}
          {option.transfer_mode === 'included' && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs border border-sky-400/30 bg-sky-400/10 text-sky-300 font-medium">
              <Bus className="h-3 w-3" strokeWidth={2} aria-hidden /> Traslado incluido
            </span>
          )}
          {option.transfer_mode === 'optional' && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs border border-sky-400/25 bg-sky-400/5 text-sky-300/80 font-medium">
              <Bus className="h-3 w-3" strokeWidth={2} aria-hidden /> Traslado opcional
            </span>
          )}
        </div>
      )}

      {/* Horarios */}
      {hasTimes && (
        <div className="rounded-xl border border-gold/10 bg-ink-soft/30 px-3 py-2 flex flex-wrap gap-x-5 gap-y-1.5">
          {option.pickup_window_es && (
            <span className="inline-flex items-center gap-1.5 text-xs text-cream/60">
              <Clock3 className="h-3.5 w-3.5 text-gold/70" strokeWidth={1.8} aria-hidden /> <span className="text-cream/40">Pick up:</span>{' '}
              <span className="text-cream/80 font-medium">{option.pickup_window_es}</span>
            </span>
          )}
          {option.dinner_time_es && (
            <span className="inline-flex items-center gap-1.5 text-xs text-cream/60">
              <UtensilsCrossed className="h-3.5 w-3.5 text-gold/70" strokeWidth={1.8} aria-hidden /> <span className="text-cream/40">Cena:</span>{' '}
              <span className="text-cream/80 font-medium">{option.dinner_time_es}</span>
            </span>
          )}
          {option.show_time_es && (
            <span className="inline-flex items-center gap-1.5 text-xs text-cream/60">
              <Drama className="h-3.5 w-3.5 text-gold/70" strokeWidth={1.8} aria-hidden /> <span className="text-cream/40">Show:</span>{' '}
              <span className="text-cream/80 font-medium">{option.show_time_es}</span>
            </span>
          )}
        </div>
      )}

      {/* Días disponibles */}
      {option.available_days.length > 0 && (
        <div className="flex items-center gap-1.5 flex-wrap">
          <span className="text-[10px] text-cream/35 uppercase tracking-wider mr-1">Días:</span>
          {[1, 2, 3, 4, 5, 6, 7].map((d) => (
            <span
              key={d}
              className={`text-[10px] px-1.5 py-0.5 rounded font-mono font-medium ${
                option.available_days.includes(d) && productAvailableDays.includes(d)
                  ? 'bg-gold/20 text-gold border border-gold/30'
                  : 'bg-ink/40 text-cream/15 border border-cream/10'
              }`}
            >
              {DAY[d]}
            </span>
          ))}
        </div>
      )}

      {/* Incluye */}
      {option.includes_es.length > 0 && (
        <div>
          <p className="text-[10px] uppercase tracking-wider text-cream/35 mb-1.5">Incluye</p>
          <ul className="space-y-1">
            {option.includes_es.map((item, i) => (
              <li key={i} className="flex items-start gap-2 text-xs text-cream/70 leading-relaxed">
                <Sparkles className="mt-0.5 h-3 w-3 shrink-0 text-gold" strokeWidth={2} aria-hidden />
                <span dangerouslySetInnerHTML={{ __html: item }} />
              </li>
            ))}
          </ul>
        </div>
      )}

      {option.menu && option.menu.content_html && (
        // Arranca cerrado — un menú con varios cursos/platos puede ser largo y no
        // queremos alargar la card por defecto (mismo criterio que ProductPage).
        <div>
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); setMenuOpen((v) => !v); }}
            className="cursor-pointer flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-gold-soft hover:text-gold"
          >
            <ChevronRight className={`h-3.5 w-3.5 transition-transform ${menuOpen ? 'rotate-90' : ''}`} strokeWidth={2} aria-hidden />
            Ver menú
          </button>
          {menuOpen && (
            <Collapse className="mt-2">
              <MenuBlock menu={option.menu} />
            </Collapse>
          )}
        </div>
      )}

      {onBook && (
        <div className="pt-1 flex justify-end">
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); onBook(); }}
            className="btn-primary"
          >
            Reservar esta opción <ArrowRight className="h-4 w-4" strokeWidth={2.2} aria-hidden />
          </button>
        </div>
      )}
    </>
  );

  return (
    <div
      data-reveal={`option-${option.id}`}
      onClick={onSelect ? () => { onSelect(); revealCard(`option-${option.id}`); } : undefined}
      className={`rounded-2xl border p-4 space-y-3 shadow-md shadow-black/15 transition ${
        selected ? 'border-gold/70 bg-ink/60 ring-1 ring-gold/40' : 'border-gold/15 bg-ink/40'
      } ${onSelect ? 'cursor-pointer' : ''}`}
    >
      {/* Nombre + precio */}
      <div
        {...(onToggle ? {
          role: 'button',
          tabIndex: 0,
          'aria-expanded': open,
          onClick: onToggle,
          onKeyDown: (e: KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onToggle(); } },
        } : {})}
        className={`flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between sm:gap-4 ${onToggle ? 'relative cursor-pointer select-none pr-8' : ''}`}
      >
        {onToggle && (
          <ChevronDown
            className={`absolute right-0 top-1 h-5 w-5 text-gold transition-transform motion-reduce:transition-none ${open ? 'rotate-180' : ''}`}
            strokeWidth={2}
            aria-hidden
          />
        )}
        <div className="flex min-w-0 items-start gap-3">
          {houseImage && (
            <span
              className={`shrink-0 h-12 w-12 md:h-14 md:w-14 overflow-hidden rounded-xl border border-gold/30 ring-1 ring-inset ring-gold/10 ${houseImageIsLogo ? 'bg-ink p-1.5' : 'bg-ink'}`}
              title={houseName ?? undefined}
            >
              <FadeImg src={houseImage} alt={houseName ?? ''} className={`h-full w-full ${houseImageIsLogo ? 'object-contain' : 'object-cover'}`} />
            </span>
          )}
          <div className="min-w-0">
            {houseName && houseImage && (
              <p className="mb-0.5 truncate text-[10px] md:text-[11px] uppercase tracking-wider text-gold-soft">{houseName}</p>
            )}
            <p className="font-display text-lg md:text-xl text-cream leading-tight">{option.name_es}</p>
            {option.name_en && option.name_en !== option.name_es && (
              <p className="text-xs text-cream/35 italic mt-0.5">{option.name_en}</p>
            )}
            {open && option.description_es && (
              <p className="text-xs text-cream/60 mt-1 leading-relaxed">{option.description_es}</p>
            )}
          </div>
        </div>
        <div className="sm:text-right shrink-0">
          <p className="text-gold font-display text-xl leading-none whitespace-nowrap">
            {usd(option.price_adult_usd)}
            {adultArs != null && (
              <> <span className="text-cream/30">/</span> <span className="text-lg">{fmtArs(adultArs)}</span></>
            )}
          </p>
          <p className="text-[10px] text-cream/40 mt-0.5">por adulto</p>
          {showChildPrice && (
            <p className="text-xs text-cream/50 mt-1">
              Menor{productChildrenAgeLabel ? ` (${productChildrenAgeLabel})` : ''}: {usd(option.price_child_usd)}
              {childArs != null && <> / {fmtArs(childArs)}</>}
            </p>
          )}
          {open && rate != null && (
            // Es el dólar con el que se cobra la tarjeta (oficial + markup), el mismo del checkout:
            // la referencia en pesos coincide con lo que paga el cliente online.
            <p className="text-[10px] text-cream/35 mt-0.5">Dólar de hoy: {fmtArs(rate)}</p>
          )}
          {commissionPercent != null && (
            <p className="text-[11px] text-gold-soft mt-1.5">Tu incentivo online: {pct(commissionPercent)} del servicio, sin el traslado</p>
          )}
          {open && commissionPercent != null && sellsCash && (
            <p className="text-[10px] text-cream/40 mt-0.5 sm:max-w-[10rem] sm:ml-auto">En efectivo: lo que cobres menos el neto a rendir</p>
          )}
        </div>
      </div>

      {open && (onToggle ? <Collapse className="space-y-3">{details}</Collapse> : details)}
    </div>
  );
}
