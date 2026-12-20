import RotatingSubtitle from '../../components/ui/RotatingSubtitle';
import { useEffect, useState } from 'react';
import { api } from '../../lib/api';
import { sellerApi } from '../../lib/sellerApi';
import { revealCard } from '../../lib/scrollToTarget';
import type { ProductDetail, ProductOption, ProductSummary } from '../../types/api';
import SellerBookingModal from '../../components/seller/SellerBookingModal';
import { OptionInfoCard } from '../../components/seller/OptionInfoCard';
import SellerQuickSettings from '../../components/seller/SellerQuickSettings';
import AvailabilityCheckModal from '../../components/AvailabilityCheckModal';
import { useSellerAuth } from '../../hooks/useSellerAuth';
import { buildHouseScheduleSummary } from '../../lib/schedule';
import IconBox from '../../components/ui/IconBox';
import { CalendarSearch, ChevronDown, Clock3, Info, MapPin, Store } from 'lucide-react';
import FadeImg from '../../components/FadeImg';
import { usd } from '../../lib/formato';

export default function SellerBooking() {
  const { me } = useSellerAuth();
  const isPermanent = me?.is_permanent ?? false;
  const cardEnabled = me?.card_enabled ?? true;
  const pinRequired = me?.team_pin_required ?? true;
  const [products, setProducts] = useState<ProductSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [expandedSlug, setExpandedSlug] = useState<string | null>(null);
  const [selectedOption, setSelectedOption] = useState<number | null>(null);
  const [expandedDetail, setExpandedDetail] = useState<ProductDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  const [booking, setBooking] = useState<{ product: ProductDetail; option: ProductOption; initialDate?: string; initialAdults?: number; initialChildren?: number } | null>(null);
  const [checkingAvailability, setCheckingAvailability] = useState<{ slug: string; name: string } | null>(null);
  // Comisión EFECTIVA por tier/servicio para tu perfil -- endpoint separado y
  // autenticado, nunca embebido en el catálogo público (api.products.*), que
  // cualquiera puede ver.
  const [commissionByOption, setCommissionByOption] = useState<Record<number, number>>({});

  useEffect(() => {
    api.products.list()
      .then(setProducts)
      .catch((err) => setError((err as Error).message))
      .finally(() => setLoading(false));
    sellerApi.optionsCommission().then(setCommissionByOption).catch(() => {});
  }, []);

  const handleToggle = async (slug: string) => {
    if (expandedSlug === slug) {
      setExpandedSlug(null);
      setExpandedDetail(null);
      setSelectedOption(null);
      return;
    }
    setExpandedSlug(slug);
    setSelectedOption(null);
    revealCard(slug);
    setExpandedDetail(null);
    setLoadingDetail(true);
    try {
      const detail = await api.products.bySlug(slug);
      setExpandedDetail(detail);
    } catch {
      setExpandedSlug(null);
    } finally {
      setLoadingDetail(false);
    }
  };

  return (
    <div className="p-4 md:p-8 max-w-4xl">
      <header className="mb-2 md:mb-3 flex flex-col gap-3">
        <div>
          <p className="text-xs uppercase tracking-[0.3em] text-gold-soft">Portal de Recomendadores</p>
          <h1 className="mt-1 font-display text-[1.65rem] md:text-4xl text-cream">Nueva Reserva</h1>
                    <RotatingSubtitle
            lines={[
              "Ingresá una reserva en nombre de un pasajero",
              "Si el servicio incluye traslado, el hotel de retiro es obligatorio; si no lo necesita, indicá «sin traslado»",
              "Una reserva en efectivo queda pendiente hasta que confirmes el cobro; a las 12 h caduca",
              "Revisá el calendario: solo muestra las fechas vendibles",
            ]}
          />
        </div>
        <SellerQuickSettings />
      </header>

      <div className="mb-4 md:mb-6 rounded-2xl border border-gold/20 bg-gold/5 p-3 md:p-4 flex items-start gap-3">
        <IconBox icon={Info} size="sm" />
        <div className="text-sm text-cream/70 leading-relaxed">
          <strong className="text-cream/90">Reservas manuales:</strong> elegí el show y la opción, completá los datos
          del pasajero y seleccioná la forma de pago.
          Usá <strong className="text-cream/80">Pago al recomendador</strong> si el pasajero paga en el momento (efectivo),
          o <strong className="text-cream/80">tarjeta</strong> para enviarle el link de pago online.
          La reserva quedará marcada como <em>ingresada manualmente por el recomendador</em>.
        </div>
      </div>

      {error && (
        <div role="alert" className="rounded-xl border border-bordeaux-light/40 bg-bordeaux-deep/20 p-3 text-sm text-cream/90 mb-4">
          {error}
        </div>
      )}

      {loading ? (
        <div className="space-y-3">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-20 rounded-2xl bg-ink-soft/60 animate-pulse" />
          ))}
        </div>
      ) : products.length === 0 ? (
        <div className="flex flex-col items-center gap-3 rounded-2xl border border-gold/15 bg-ink-soft/30 p-8 text-center text-sm text-cream/55"><IconBox icon={Store} />No hay shows disponibles.</div>
      ) : (
        <div className="space-y-3">
          {products.map((product) => {
            const isExpanded = expandedSlug === product.slug;
            return (
              <div
                key={product.id}
                data-reveal={product.slug}
                className={`rounded-2xl border overflow-hidden transition-colors shadow-md shadow-black/20 ${
                  isExpanded ? 'border-gold/35 bg-ink-soft/60' : 'border-gold/15 bg-ink-soft/40'
                }`}
              >
                {/* Header del producto */}
                <div className="w-full flex items-center gap-2 px-5 py-4 hover:bg-gold/5 transition">
                  <button
                    type="button"
                    onClick={() => handleToggle(product.slug)}
                    className="flex-1 min-w-0 flex items-center gap-4 text-left"
                  >
                    {product.hero_image && (
                      <FadeImg
                        src={product.hero_image}
                        alt=""
                        className="h-14 w-14 rounded-xl object-cover shrink-0 border border-gold/15"
                      />
                    )}
                    <div className="flex-1 min-w-0">
                      <p className="text-cream font-semibold">{product.name}</p>
                      <p className="text-xs text-gold-soft">{product.venue_name}</p>
                      {product.short_description_es && (
                        <p className="text-xs text-cream/50 mt-0.5 line-clamp-1">{product.short_description_es}</p>
                      )}
                    </div>
                    <div className="hidden sm:flex items-center gap-3 shrink-0">
                      {product.starting_price_usd != null && (
                        <span className="text-gold text-sm font-display">desde {usd(product.starting_price_usd)}</span>
                      )}
                      <ChevronDown aria-hidden className={`h-4 w-4 text-gold/60 transition-transform ${isExpanded ? 'rotate-180' : ''}`} strokeWidth={2} />
                    </div>
                    <ChevronDown aria-hidden className={`sm:hidden h-4 w-4 shrink-0 text-gold/60 transition-transform ${isExpanded ? 'rotate-180' : ''}`} strokeWidth={2} />
                  </button>
                  <button
                    type="button"
                    onClick={(e) => { e.stopPropagation(); setCheckingAvailability({ slug: product.slug, name: product.name }); }}
                    className="btn-ghost shrink-0 !px-3 !py-1.5 text-xs whitespace-nowrap"
                  >
                    <CalendarSearch className="h-3.5 w-3.5" strokeWidth={1.9} aria-hidden />
                    <span className="hidden sm:inline">Verificar disponibilidad</span>
                  </button>
                </div>

                {/* Opciones expandidas */}
                {isExpanded && (
                  <div className="border-t border-gold/10 px-5 py-4 space-y-4">
                    {/* Info rápida del lugar */}
                    {expandedDetail && (expandedDetail.address_es || buildHouseScheduleSummary(expandedDetail)) && (
                      <div className="flex flex-wrap gap-x-6 gap-y-1 text-xs text-cream/55 border-b border-gold/10 pb-3">
                        {expandedDetail.address_es && (
                          <span className="inline-flex items-center gap-1"><MapPin className="h-3.5 w-3.5 text-gold/70" strokeWidth={1.9} aria-hidden /> {expandedDetail.address_es}</span>
                        )}
                        {buildHouseScheduleSummary(expandedDetail) && (
                          <span className="inline-flex items-center gap-1"><Clock3 className="h-3.5 w-3.5 text-gold/70" strokeWidth={1.9} aria-hidden /> {buildHouseScheduleSummary(expandedDetail)}</span>
                        )}
                      </div>
                    )}

                    {loadingDetail ? (
                      <div className="space-y-2">
                        {[1, 2].map((i) => <div key={i} className="h-32 rounded-2xl bg-ink-soft/60 animate-pulse" />)}
                      </div>
                    ) : expandedDetail ? (
                      expandedDetail.options.length === 0 ? (
                        <p className="text-sm text-cream/40">Sin opciones disponibles.</p>
                      ) : (
                        <div className="space-y-3">
                          {expandedDetail.options.map((opt) => (
                            <OptionInfoCard
                              key={opt.id}
                              option={opt}
                              productAvailableDays={expandedDetail.available_days}
                              productChildrenAgeLabel={expandedDetail.children_age_label}
                              commissionPercent={commissionByOption[opt.id]}
                              sellsCash={isPermanent}
                              houseName={expandedDetail.name}
                              houseImage={expandedDetail.logo_url ?? expandedDetail.hero_image}
                              houseImageIsLogo={!!expandedDetail.logo_url}
                              selected={selectedOption === opt.id}
                              onSelect={() => setSelectedOption(opt.id)}
                              onBook={() => setBooking({ product: expandedDetail, option: opt })}
                            />
                          ))}
                        </div>
                      )
                    ) : null}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {booking && (
        <SellerBookingModal
          product={booking.product}
          option={booking.option}
          initialDate={booking.initialDate}
          initialAdults={booking.initialAdults}
          initialChildren={booking.initialChildren}
          isPermanent={isPermanent}
          cardEnabled={cardEnabled}
          pinRequired={pinRequired}
          onClose={() => setBooking(null)}
        />
      )}

      {checkingAvailability && (
        <AvailabilityCheckModal
          productSlug={checkingAvailability.slug}
          productName={checkingAvailability.name}
          onClose={() => setCheckingAvailability(null)}
          onBookDate={(product, option, date, pax) => {
            setCheckingAvailability(null);
            setBooking({ product, option, initialDate: date, initialAdults: pax?.adults, initialChildren: pax?.children });
          }}
        />
      )}
    </div>
  );
}
