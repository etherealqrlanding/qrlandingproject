import { forwardRef } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ArrowRight, MapPin, Star } from 'lucide-react';
import type { ProductSummary } from '../types/api';
import { localized, localizedArray } from '../lib/i18nFields';
import { useExchangeRate } from '../lib/useExchangeRate';
import FadeImg from './FadeImg';
import { FileteCorners } from './Filete';
import { ars, usd } from '../lib/formato';

const MAX_OPTION_TAGS = 2;
// Mobile es texto plano (sin el padding/borde de los pills de desktop), así que entran
// más nombres en el mismo espacio — se permiten 2 líneas antes de resumir en "+N".
const MAX_OPTION_TAGS_MOBILE = 4;

interface Props {
  product: ProductSummary;
  /** Resalta la card (ej. al volver del detalle, para ubicar desde dónde se venía). */
  highlighted?: boolean;
  /** Se dispara al hacer click, antes de navegar — para que el listado recuerde esta card. */
  onNavigate?: () => void;
  /** Clases extra para el link raíz (ej. ocultar la card en ciertos breakpoints). */
  className?: string;
  /** Una de las primeras tarjetas de la pantalla: su foto baja primero. */
  priority?: boolean;
}

const ProductCard = forwardRef<HTMLAnchorElement, Props>(function ProductCard(
  { product, highlighted, onNavigate, className, priority },
  ref,
) {
  const { t, i18n } = useTranslation();
  const lang = i18n.resolvedLanguage;
  const exchangeRate = useExchangeRate();
  const description = localized(product, 'short_description', lang);
  const neighborhood = localized(product, 'neighborhood', lang);
  const tagline = localized(product, 'tagline', lang);
  const badge = localized(product, 'badge', lang);
  const optionNames = localizedArray(product, 'option_names', lang);
  const startingArs = (exchangeRate != null && product.starting_price_usd != null)
    ? Math.round(product.starting_price_usd * exchangeRate) : null;

  return (
    <Link
      ref={ref}
      to={`/shows/${product.slug}`}
      onClick={onNavigate}
      className={`group block rounded-2xl overflow-hidden border bg-ink-soft shadow-lg shadow-black/20 transition duration-500 hover:-translate-y-1 hover:shadow-xl hover:shadow-black/30 active:translate-y-0 active:scale-[0.99] relative sm:aspect-[4/5] ${
        highlighted
          ? 'border-gold ring-2 ring-gold ring-offset-2 ring-offset-ink shadow-[0_0_28px_rgba(200,168,90,0.35)]'
          : 'border-gold/15 hover:border-gold/45'
      } ${className ?? ''}`}
    >
      {/* Foto: tira arriba en mobile (flujo normal, no se corta nada del texto), overlay completo desde sm+ */}
      <div className="relative aspect-[4/3] sm:absolute sm:inset-0 sm:aspect-auto">
        {product.hero_image ? (
          <FadeImg
            priority={priority}
            src={product.hero_image}
            alt={product.name}
            className="absolute inset-0 h-full w-full object-cover opacity-90 sm:opacity-70 transition duration-700 group-hover:scale-105 group-hover:opacity-90"
          />
        ) : (
          <div className="absolute inset-0 bg-gradient-to-br from-bordeaux-deep to-ink" />
        )}
        <div className="hidden sm:block absolute inset-0 bg-gradient-to-t from-ink via-ink/40 to-transparent" />
        {neighborhood && (
          <div className="absolute left-2 top-2 sm:left-3 sm:top-3 z-10 max-w-[70%]">
            <span className="flex items-center gap-1 truncate text-[10px] sm:text-xs font-medium px-2 sm:px-2.5 py-1 rounded-full bg-ink/75 backdrop-blur-md border border-cream/15 text-cream shadow-md">
              <MapPin className="h-3 w-3 shrink-0 text-gold" strokeWidth={2} aria-hidden />
              <span className="truncate">{neighborhood}</span>
            </span>
          </div>
        )}
        {badge && (
          // Píldora dorada arriba a la derecha (antes era una cinta diagonal en la esquina).
          <span className="absolute right-2 top-2 sm:right-3 sm:top-3 z-10 inline-flex max-w-[45%] items-center gap-1 rounded-full bg-gradient-to-b from-gold-soft to-gold px-2 sm:px-2.5 py-1 text-[9px] sm:text-[10px] font-bold uppercase tracking-wide text-ink shadow-md pointer-events-none">
            <Star className="h-3 w-3 shrink-0" fill="currentColor" strokeWidth={0} aria-hidden />
            <span className="truncate">{badge}</span>
          </span>
        )}
      </div>

      {/* Fileteado en las esquinas; queda por debajo de las etiquetas (z-10). */}
      <FileteCorners className="h-7 w-7" />

      {/* Info: debajo de la foto en mobile, superpuesta abajo desde sm+ */}
      <div className="p-3 sm:absolute sm:inset-x-0 sm:bottom-0 sm:p-5">
        <p className="text-[10px] sm:text-xs font-bold uppercase tracking-widest text-gold-soft">
          {tagline || product.venue_name}
        </p>
        <h3 className="mt-0.5 sm:mt-1 font-display text-lg sm:text-2xl text-cream leading-tight">
          {product.name}
        </h3>
        {description && (
          <p className="mt-1.5 sm:mt-2 text-xs sm:text-sm text-cream/70 line-clamp-4 sm:line-clamp-2">{description}</p>
        )}
        {optionNames.length > 0 && (
          <>
            {/* Mobile: texto compacto en vez de pills (hasta 2 líneas), con "+N" si sobran */}
            <p className="sm:hidden mt-1 text-[10px] text-gold-soft/80 line-clamp-2">
              {optionNames.slice(0, MAX_OPTION_TAGS_MOBILE).join(' · ')}
              {optionNames.length > MAX_OPTION_TAGS_MOBILE && ` +${optionNames.length - MAX_OPTION_TAGS_MOBILE}`}
            </p>
            {/* Desktop: pills, como antes */}
            <div className="hidden sm:flex mt-2 flex-wrap gap-1">
              {optionNames.slice(0, MAX_OPTION_TAGS).map((name) => (
                <span
                  key={name}
                  className="text-[10px] px-1.5 py-0.5 rounded-full border border-gold/20 bg-gold/5 text-gold-soft truncate max-w-[140px]"
                >
                  {name}
                </span>
              ))}
              {optionNames.length > MAX_OPTION_TAGS && (
                <span className="text-[10px] px-1.5 py-0.5 rounded-full border border-gold/10 text-cream/40">
                  +{optionNames.length - MAX_OPTION_TAGS}
                </span>
              )}
            </div>
          </>
        )}
        <div className="mt-2 sm:mt-4 flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
          {product.starting_price_usd != null && (
            <div>
              <span className="text-[9px] sm:text-[10px] uppercase tracking-wide text-cream/50 font-semibold block">
                {t('product.from')}
              </span>
              <div className="flex items-baseline gap-1">
                <span className="text-base sm:text-lg font-bold text-gold">{usd(product.starting_price_usd)}</span>
                {startingArs != null && (
                  <span className="text-[11px] sm:text-xs text-cream/50 font-medium">
                    · {ars(startingArs)}
                  </span>
                )}
              </div>
            </div>
          )}
          <span className="shrink-0 inline-flex items-center gap-1 rounded-full bg-gold px-3 sm:px-3.5 py-1.5 sm:py-2 text-[11px] sm:text-xs font-semibold text-ink shadow-md transition group-hover:bg-gold-soft">
            {t('product.view_more')}
            <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" strokeWidth={2.2} aria-hidden />
          </span>
        </div>
      </div>
    </Link>
  );
});

export default ProductCard;
