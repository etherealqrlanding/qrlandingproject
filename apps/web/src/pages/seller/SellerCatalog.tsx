import RotatingSubtitle from '../../components/ui/RotatingSubtitle';
import { useEffect, useState } from 'react';
import { api } from '../../lib/api';
import { sellerApi } from '../../lib/sellerApi';
import type { ProductDetail, ProductOption, ProductSummary } from '../../types/api';
import { OptionInfoCard } from '../../components/seller/OptionInfoCard';
import SellerBookingModal from '../../components/seller/SellerBookingModal';
import SellerQuickSettings from '../../components/seller/SellerQuickSettings';
import AvailabilityCheckModal from '../../components/AvailabilityCheckModal';
import ShareButton from '../../components/ShareButton';
import Collapse from '../../components/Collapse';
import { revealCard } from '../../lib/scrollToTarget';
import { initialOpenCards, toggleCard } from '../../lib/openCards';
import { useSellerAuth } from '../../hooks/useSellerAuth';
import { buildShareUrl } from '../../lib/shareLinks';
import { buildHouseScheduleSummary } from '../../lib/schedule';
import IconBox from '../../components/ui/IconBox';
import { CalendarSearch, ChevronDown, Clock3, Info, MapPin, Store } from 'lucide-react';
import FadeImg from '../../components/FadeImg';
import { usd } from '../../lib/formato';

export default function SellerCatalog() {
  const { me } = useSellerAuth();
  const isPermanent = me?.is_permanent ?? false;
  const cardEnabled = me?.card_enabled ?? true;
  const pinRequired = me?.team_pin_required ?? true;
  const [products, setProducts] = useState<ProductSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  // Servicios desplegados de la casa abierta (hasta dos). null = todavía no se tocó ninguno en esta casa.
  const [openOptions, setOpenOptions] = useState<number[] | null>(null);
  const [details, setDetails] = useState<Record<string, ProductDetail | 'loading' | 'error'>>({});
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
    if (expanded === slug) {
      setExpanded(null);
      setOpenOptions(null);
      return;
    }
    setExpanded(slug);
    setOpenOptions(null);
    revealCard(slug);
    if (details[slug]) return;
    setDetails((prev) => ({ ...prev, [slug]: 'loading' }));
    try {
      const detail = await api.products.bySlug(slug);
      setDetails((prev) => ({ ...prev, [slug]: detail }));
    } catch {
      setDetails((prev) => ({ ...prev, [slug]: 'error' }));
    }
  };

  return (
    <div className="p-4 md:p-8 max-w-5xl">
      <header className="mb-2 flex flex-col gap-3">
        <div>
          <p className="text-xs uppercase tracking-[0.3em] text-gold-soft">Portal de Recomendadores</p>
          <h1 className="mt-1 font-display text-[1.65rem] md:text-4xl text-cream">Catálogo de Shows</h1>
          <RotatingSubtitle
            lines={[
              'Info completa de cada servicio para asesorar a tus pasajeros',
              'Tocá un show para ver horarios, qué incluye y los días disponibles',
              'Con «Disponibilidad» ves qué fechas tienen lugar antes de prometerle algo al pasajero',
              'Con «Compartir» le mandás el show a tu pasajero con tu alias, y la venta queda a tu nombre',
              'El % que ves en cada servicio es tu incentivo por venta online (tarjeta o PIX)',
            ]}
          />
        </div>
        <SellerQuickSettings />
      </header>

      <div className="mt-3 mb-5 md:mb-7 rounded-2xl border border-gold/20 bg-gold/5 px-3 md:px-4 py-3 text-xs md:text-sm text-cream/70 flex items-start gap-3">
        <IconBox icon={Info} size="sm" />
        <span>
          Hacé click en un show para ver todos los detalles: horarios, qué incluye, precios y días disponibles.
          Usá esta sección para responder preguntas de tus pasajeros rápidamente.
        </span>
      </div>

      {error && (
        <div role="alert" className="rounded-xl border border-bordeaux-light/40 bg-bordeaux-deep/20 p-3 text-sm text-cream/90 mb-6">{error}</div>
      )}

      {loading ? (
        <div className="space-y-3">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-20 rounded-2xl bg-ink-soft/60 animate-pulse" />
          ))}
        </div>
      ) : products.length === 0 ? (
        <div className="flex flex-col items-center gap-3 rounded-2xl border border-gold/15 bg-ink-soft/30 p-8 text-center text-sm text-cream/55"><IconBox icon={Store} />No hay shows disponibles.</div>
      ) : (
        <div className="space-y-3">
          {products.map((product) => {
            const isOpen = expanded === product.slug;
            const detail = details[product.slug];

            return (
              <div
                key={product.id}
                data-reveal={product.slug}
                className={`rounded-2xl border overflow-hidden transition-colors shadow-md shadow-black/20 ${
                  isOpen ? 'border-gold/35 bg-ink-soft/60' : 'border-gold/15 bg-ink-soft/40'
                }`}
              >
                {/* Header del producto */}
                {/* En el celular los botones van en una segunda fila: así el nombre de la casa se lee entero. */}
                <div className="w-full flex flex-wrap items-center gap-x-2 gap-y-3 px-5 py-4 hover:bg-gold/5 transition sm:flex-nowrap">
                  <button
                    type="button"
                    onClick={() => handleToggle(product.slug)}
                    className="w-full sm:w-auto flex-1 min-w-0 flex items-center gap-4 text-left"
                  >
                    {product.hero_image && (
                      <FadeImg
                        src={product.hero_image}
                        alt=""
                        className="h-14 w-14 rounded-xl object-cover shrink-0 border border-gold/15"
                      />
                    )}
                    <div className="flex-1 min-w-0">
                      <p className="text-cream font-semibold truncate">{product.name}</p>
                      <p className="text-xs text-gold-soft truncate">{product.venue_name}</p>
                      {product.short_description_es && (
                        <p className="text-xs text-cream/50 mt-0.5 line-clamp-1">{product.short_description_es}</p>
                      )}
                    </div>
                    <div className="hidden sm:flex items-center gap-3 shrink-0">
                      {product.starting_price_usd != null && (
                        <span className="text-gold text-sm font-display">desde {usd(product.starting_price_usd)}</span>
                      )}
                      <ChevronDown aria-hidden className={`h-4 w-4 text-gold/60 transition-transform ${isOpen ? 'rotate-180' : ''}`} strokeWidth={2} />
                    </div>
                    <ChevronDown aria-hidden className={`sm:hidden h-4 w-4 shrink-0 text-gold/60 transition-transform ${isOpen ? 'rotate-180' : ''}`} strokeWidth={2} />
                  </button>
                  <div className="flex w-full items-center gap-2 sm:w-auto sm:shrink-0">
                  <button
                    type="button"
                    onClick={(e) => { e.stopPropagation(); setCheckingAvailability({ slug: product.slug, name: product.name }); }}
                    className="btn-ghost flex-1 justify-center sm:flex-none shrink-0 !px-3 !py-1.5 text-xs whitespace-nowrap"
                  >
                    <CalendarSearch className="h-3.5 w-3.5" strokeWidth={1.9} aria-hidden />
                    <span className="sm:hidden">Disponibilidad</span>
                    <span className="hidden sm:inline">Verificar disponibilidad</span>
                  </button>
                  {me?.alias && (
                    <ShareButton
                      className="flex-1 sm:flex-none sm:shrink-0"
                      fullWidth
                      url={buildShareUrl(`/shows/${product.slug}`, me.alias)}
                      title={product.name}
                      waMessage={`Hola! Te paso el link para reservar la experiencia: ${buildShareUrl(`/shows/${product.slug}`, me.alias)}`}
                      label="Compartir"
                    />
                  )}
                  </div>
                </div>

                {/* Detalle expandido */}
                {isOpen && (
                  <Collapse className="border-t border-gold/10 px-5 py-5 space-y-5">
                    {detail === 'loading' && (
                      <div className="space-y-3">
                        {[1, 2].map((i) => (
                          <div key={i} className="h-32 rounded-xl bg-ink-soft/60 animate-pulse" />
                        ))}
                      </div>
                    )}

                    {detail === 'error' && (
                      <p role="alert" className="text-sm text-bordeaux-light">No se pudo cargar el detalle. Intentá de nuevo.</p>
                    )}

                    {detail && detail !== 'loading' && detail !== 'error' && (
                      <>
                        {/* Info del lugar */}
                        <div className="grid sm:grid-cols-2 gap-4 text-sm">
                          {detail.long_description_es && (
                            <div className="sm:col-span-2">
                              <p className="text-[10px] uppercase tracking-wider text-cream/35 mb-1">Descripción</p>
                              <p className="text-cream/70 leading-relaxed text-sm">{detail.long_description_es}</p>
                            </div>
                          )}
                          {detail.address_es && (
                            <div>
                              <p className="flex items-center gap-1 text-[10px] uppercase tracking-wider text-cream/45 mb-1"><MapPin className="h-3 w-3 text-gold/70" strokeWidth={2} aria-hidden /> Dirección</p>
                              <p className="text-cream/80 text-sm">{detail.address_es}</p>
                            </div>
                          )}
                          {buildHouseScheduleSummary(detail) && (
                            <div>
                              <p className="flex items-center gap-1 text-[10px] uppercase tracking-wider text-cream/45 mb-1"><Clock3 className="h-3 w-3 text-gold/70" strokeWidth={2} aria-hidden /> Horario general</p>
                              <p className="text-cream/80 text-sm">{buildHouseScheduleSummary(detail)}</p>
                            </div>
                          )}
                        </div>

                        {/* Imágenes extras */}
                        {detail.images.filter((img) => !img.is_hero).length > 0 && (
                          <div className="flex gap-2 overflow-x-auto pb-1">
                            {detail.images.filter((img) => !img.is_hero).map((img) => (
                              <FadeImg
                                key={img.id}
                                src={img.url}
                                alt={img.alt_text ?? ''}
                                className="h-24 w-36 rounded-xl object-cover shrink-0 border border-gold/15"
                              />
                            ))}
                          </div>
                        )}

                        {/* Opciones */}
                        <div>
                          <p className="text-xs uppercase tracking-widest text-gold-soft mb-3">
                            Opciones disponibles ({detail.options.length})
                          </p>
                          {detail.options.length > 1 && (
                            <p className="-mt-2 mb-3 text-xs text-cream/55">Tocá un servicio para ver todo lo que incluye. Podés abrir dos a la vez para compararlos.</p>
                          )}
                          {detail.options.length === 0 ? (
                            <p className="text-sm text-cream/40">Sin opciones cargadas.</p>
                          ) : (
                            <div className="space-y-3">
                              {detail.options.map((opt) => {
                                const openIds = openOptions ?? initialOpenCards(detail.options.map((o) => o.id));
                                const isOpenOption = openIds.includes(opt.id);
                                return (
                                <OptionInfoCard
                                  key={opt.id}
                                  option={opt}
                                  productAvailableDays={detail.available_days}
                                  productChildrenAgeLabel={detail.children_age_label}
                                  commissionPercent={commissionByOption[opt.id]}
                                  sellsCash={isPermanent}
                                  houseName={detail.name}
                                  houseImage={detail.logo_url ?? detail.hero_image}
                                  houseImageIsLogo={!!detail.logo_url}
                                  selected={isOpenOption}
                                  open={isOpenOption}
                                  onToggle={() => {
                                    setOpenOptions(toggleCard(openIds, opt.id));
                                    if (!isOpenOption) revealCard(`option-${opt.id}`);
                                  }}
                                  onBook={() => setBooking({ product: detail, option: opt })}
                                />
                                );
                              })}
                            </div>
                          )}
                        </div>
                      </>
                    )}
                  </Collapse>
                )}
              </div>
            );
          })}
        </div>
      )}

      {!loading && products.length > 0 && (
        <p className="mt-4 text-xs text-cream/25 text-right">{products.length} show{products.length !== 1 ? 's' : ''} disponibles</p>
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
