import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Listbox, ListboxButton, ListboxOption, ListboxOptions } from '@headlessui/react';
import { Check, ChevronDown, Landmark } from 'lucide-react';
import { api } from '../lib/api';
import type { ProductSummary } from '../types/api';
import { dropdownOption, dropdownPanel } from './nav/navStyles';
import FadeImg from './FadeImg';
import { formatAmount } from '../lib/formato';

// Se baja una sola vez por visita: cambiar de casa no vuelve a pedir la lista.
let cache: ProductSummary[] | null = null;

/**
 * Selector para saltar de una casa de tango a otra sin volver al listado (13/12). Va al lado de
 * "Compartir" en la cabecera de cada casa. La lista se abre con el alto que haya disponible, igual que
 * el buscador de la home, y la casa en la que estás queda marcada.
 */
export default function HouseSwitcher({ currentSlug, className = '' }: { currentSlug: string; className?: string }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [houses, setHouses] = useState<ProductSummary[]>(cache ?? []);

  useEffect(() => {
    if (cache) return;
    api.products.list().then((d) => { cache = d; setHouses(d); }).catch(() => {});
  }, []);

  if (houses.length < 2) return null;

  return (
    <Listbox value={currentSlug} onChange={(slug: string) => { if (slug !== currentSlug) navigate(`/shows/${slug}`); }}>
      <div className={`relative ${className}`}>
        <ListboxButton
          aria-label={t('product.switch_house')}
          className="inline-flex items-center gap-2 rounded-full border border-gold/30 bg-ink-soft/60 px-3.5 py-1.5 text-sm text-cream/90 transition hover:border-gold/60 hover:text-gold focus:outline-none focus:ring-1 focus:ring-gold/40"
        >
          {({ open }) => (
            <>
              <Landmark className="h-4 w-4 text-gold" strokeWidth={1.8} aria-hidden />
              <span>{t('product.switch_house')}</span>
              <ChevronDown aria-hidden className={`h-3.5 w-3.5 text-gold transition-transform duration-200 ${open ? 'rotate-180' : ''}`} strokeWidth={2} />
            </>
          )}
        </ListboxButton>
        <ListboxOptions
          transition
          modal={false}
          anchor={{ to: 'bottom end', gap: 8, padding: 5 }}
          className={`z-50 w-[min(22rem,calc(100vw-1.5rem))] max-h-[var(--anchor-max-height)] overflow-auto ${dropdownPanel}`}
        >
          {houses.map((h) => {
            const thumb = h.logo_url ?? h.hero_image;
            return (
              <ListboxOption key={h.slug} value={h.slug} className={`${dropdownOption} px-3 py-2.5 flex items-center gap-3 text-cream/90`}>
                {({ selected }) => (
                  <>
                    <span className={`shrink-0 h-10 w-10 rounded-md overflow-hidden border border-gold/15 bg-ink ${h.logo_url ? 'p-1' : ''}`}>
                      {thumb
                        ? <FadeImg src={thumb} alt="" className={`h-full w-full ${h.logo_url ? 'object-contain' : 'object-cover'}`} />
                        : <span className="flex h-full w-full items-center justify-center text-cream/20"><Landmark className="h-4 w-4" aria-hidden /></span>}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-medium leading-snug">{h.name}</span>
                      {h.starting_price_usd != null && (
                        <span className="block text-[11px] text-gold/90">{t('hero.quick_select.from_price', { price: formatAmount(h.starting_price_usd) })}</span>
                      )}
                    </span>
                    {selected && <Check aria-hidden className="h-4 w-4 shrink-0 text-gold" strokeWidth={2} />}
                  </>
                )}
              </ListboxOption>
            );
          })}
        </ListboxOptions>
      </div>
    </Listbox>
  );
}
