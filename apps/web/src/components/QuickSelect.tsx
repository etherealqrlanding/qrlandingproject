import type { ReactNode } from 'react';
import { Check, ChevronDown, MousePointerClick } from 'lucide-react';
import { dropdownOption, dropdownPanel } from './nav/navStyles';
import { Listbox, ListboxButton, ListboxLabel, ListboxOption, ListboxOptions } from '@headlessui/react';
import FadeImg from './FadeImg';

export interface QuickSelectOption {
  value: string;
  label: string;
  /** Precio corto alineado a la derecha del nombre, ej. "USD 63". */
  price?: string;
  /** Chips ícono + palabra (ej. "Cena", "Traslado") — no emojis. */
  tags?: { icon: ReactNode; label: string }[];
  /** Línea secundaria compacta (servicios de la casa, descripción del servicio). Hace quiebre de línea, no se corta. */
  meta?: string;
  /** Miniatura a la izquierda de la opción (ej. hero_image de la casa). undefined = sin columna de miniatura. */
  thumbnail?: string | null;
}

interface QuickSelectProps {
  label: string;
  icon: ReactNode;
  placeholder: string;
  options: QuickSelectOption[];
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  loading?: boolean;
  /** Cartelito que señala este selector a quien entra por primera vez (con borde que titila). null = sin cartel. */
  hint?: string | null;
  /** Versión corta del cartel para el celular (si no se pasa, se usa `hint` en todos los tamaños). */
  hintShort?: string;
}

/**
 * Selector a medida (Headless UI Listbox) para el hero: el <select> nativo no
 * permite restylear la lista desplegada (queda blanca, del SO). Con esto el
 * panel abierto también respeta la paleta oscura/dorada de la marca.
 */
export default function QuickSelect({
  label, icon, placeholder, options, value, onChange, disabled, loading, hint, hintShort,
}: QuickSelectProps) {
  const selected = options.find((o) => o.value === value) ?? null;
  const isDisabled = Boolean(disabled) || options.length === 0;

  return (
    <Listbox as="div" value={value} onChange={onChange} disabled={isDisabled} data-quickselect className="scroll-below-header">
      {({ open: listOpen }) => (<>
      <ListboxLabel className="block text-[10px] sm:text-xs font-medium uppercase tracking-[0.2em] sm:tracking-[0.25em] text-gold-soft mb-1 sm:mb-2">
        {label}
      </ListboxLabel>
      <div className="relative">
        {hint && !isDisabled && !listOpen && (
          <>
            {/* Borde dorado que "respira" alrededor del selector + cartel que lo señala. */}
            <span aria-hidden className="pointer-events-none absolute -inset-1 rounded-2xl border-2 border-gold animate-hint-glow" />
            <span
              role="note"
              className="pointer-events-none absolute -top-3 right-2 z-10 inline-flex items-center gap-1 rounded-full bg-gold px-2.5 py-0.5 text-[11px] sm:text-xs font-semibold text-ink shadow-lg shadow-black/40 animate-hint-float"
            >
              <MousePointerClick className="h-3.5 w-3.5" strokeWidth={2.2} aria-hidden />
              {/* En el celular, la versión corta: la frase completa es más ancha que el lugar libre al lado
                  del rótulo y lo tapaba ("CASA DE TANGO"). */}
              {hintShort ? (
                <>
                  <span className="sm:hidden">{hintShort}</span>
                  <span className="hidden sm:inline">{hint}</span>
                </>
              ) : hint}
            </span>
          </>
        )}
        <ListboxButton
          // Selector clave: al abrirlo, la página sube hasta dejar el rótulo ("Casa de Tango" / "Servicio") arriba
          // de la pantalla, así la lista se despliega con todo el alto disponible y se ven muchas opciones sin scrollear.
          onClick={(e) => {
            e.currentTarget.closest('[data-quickselect]')?.scrollIntoView({ block: 'start', behavior: 'instant' as ScrollBehavior });
          }}
          className={`w-full flex items-center gap-2.5 sm:gap-3 rounded-xl border px-2.5 py-2 sm:px-3.5 sm:py-3 md:py-[clamp(0.75rem,1.8vh,1rem)] text-left transition ${
            isDisabled
              ? 'border-gold/10 bg-ink/40 text-cream/30 cursor-not-allowed'
              : 'border-gold/30 bg-ink text-cream hover:border-gold/50 focus:outline-none focus:ring-1 focus:ring-gold/40 focus:border-gold/60'
          } ${loading ? 'animate-pulse' : ''}`}
        >
          {({ open }) => (
            <>
              <span className={`flex h-8 w-8 sm:h-9 sm:w-9 shrink-0 items-center justify-center rounded-lg border ${
                isDisabled ? 'border-cream/10 text-cream/20' : 'border-gold/35 bg-gold/10 text-gold'
              }`}>
                {icon}
              </span>
              <span className="flex-1 font-medium text-sm leading-snug">
                {selected ? selected.label : placeholder}
              </span>
              <ChevronDown
                aria-hidden
                className={`h-4 w-4 shrink-0 transition-transform duration-200 ${open ? 'rotate-180' : ''} ${
                  isDisabled ? 'text-cream/20' : 'text-gold'
                }`}
                strokeWidth={1.8}
              />
            </>
          )}
        </ListboxButton>

        {/* anchor: la lista se dibuja en la capa superior de la página, pegada al botón (07/12: con
            `absolute` quedaba DETRÁS de la tarjeta "Cómo reservás", que por su animación forma otra capa). */}
        <ListboxOptions
          transition
          modal={false}
          // padding 5: la lista termina 5 px antes del borde inferior de la pantalla, nunca pegada al filo.
          // El alto máximo es todo el espacio que queda bajo el botón (--anchor-max-height), en cada resolución.
          anchor={{ to: 'bottom start', gap: 8, padding: 5 }}
          className={`z-50 w-[var(--button-width)] max-h-[var(--anchor-max-height)] overflow-auto ${dropdownPanel}`}
        >
          {options.map((opt) => (
            <ListboxOption
              key={opt.value}
              value={opt.value}
              className={`${dropdownOption} px-3 py-2.5 flex items-center justify-between gap-3 text-cream/90`}
            >
              {({ selected: isSelected }) => (
                <>
                  {opt.thumbnail !== undefined && (
                    <span className="shrink-0 h-10 w-10 rounded-md overflow-hidden bg-ink border border-gold/10">
                      {opt.thumbnail ? (
                        <FadeImg src={opt.thumbnail} alt="" className="h-full w-full object-cover" />
                      ) : (
                        <span className="flex h-full w-full items-center justify-center text-cream/15">{icon}</span>
                      )}
                    </span>
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="flex items-start justify-between gap-2">
                      <span className="font-medium text-sm leading-snug">{opt.label}</span>
                      {opt.price && (
                        <span className="shrink-0 text-right text-[11px] font-medium leading-tight text-gold/90 pt-0.5">
                          {opt.price}
                        </span>
                      )}
                    </span>
                    {opt.tags && opt.tags.length > 0 && (
                      <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5">
                        {opt.tags.map((tag, i) => (
                          <span key={i} className="inline-flex items-center gap-1 text-[11px] text-cream/60">
                            <span className="shrink-0 text-gold/70">{tag.icon}</span>
                            {tag.label}
                          </span>
                        ))}
                      </span>
                    )}
                    {opt.meta && (
                      <span className="mt-0.5 block text-[11px] leading-snug text-cream/50">{opt.meta}</span>
                    )}
                  </span>
                  {isSelected && (
                    <Check aria-hidden className="h-4 w-4 shrink-0 text-gold" strokeWidth={2} />
                  )}
                </>
              )}
            </ListboxOption>
          ))}
        </ListboxOptions>
      </div>
      </>)}
    </Listbox>
  );
}
