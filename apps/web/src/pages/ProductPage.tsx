import { hoyBuenosAires, sumarDias } from '../lib/fechas';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { api, type SellerPublicInfo, type AvailabilityDay } from '../lib/api';
import type { ProductDetail, ProductOption } from '../types/api';
import MenuBlock from '../components/MenuBlock';
import { localized, localizedArray } from '../lib/i18nFields';
import { getStoredRef, clearRef } from '../lib/referral';
import { buildShareUrl } from '../lib/shareLinks';
import { ApiError } from '../lib/api';
import Carousel from '../components/Carousel';
import CardSlideshow from '../components/CardSlideshow';
import CheckoutForm from '../components/CheckoutForm';
import ShareButton from '../components/ShareButton';
import HouseSwitcher from '../components/HouseSwitcher';
import Collapse from '../components/Collapse';
import { useExchangeRate } from '../lib/useExchangeRate';
import NumberStepper from '../components/NumberStepper';
import { computeBookingTotals, round2, transferPriceRange, transferUnitPrice, transferZoneNote } from '../lib/pricing';
import { zoneForHotel, useHotels } from '../lib/hotels';
import TransferSection from '../components/TransferSection';
import { Bus, CalendarDays, ChevronDown, MapPin, Sparkles } from 'lucide-react';
import { buildHouseScheduleLines } from '../lib/schedule';
import AvailabilityCalendar from '../components/AvailabilityCalendar';
import { scrollToTarget } from '../lib/scrollToTarget';
import { initialOpenCards, openCard, toggleCard } from '../lib/openCards';
import { useIsPhone } from '../lib/useIsPhone';
import { createPortal } from 'react-dom';
import BackClose from '../components/BackClose';
import ModalClose from '../components/ModalClose';
import { useOnlinePayments } from '../lib/usePaymentMethods';
import { payKey, howToBookStep3, cardTextKey } from '../lib/paymentCopy';
import FadeImg from '../components/FadeImg';
import { ars, usd, formatAmount } from '../lib/formato';

// Convierte un link normal de YouTube (watch?v=, youtu.be/, shorts/) a su URL de embed.
// Devuelve null si no se pudo reconocer el formato (el video simplemente no se muestra).
function youtubeEmbedUrl(url: string): string | null {
  try {
    const u = new URL(url);
    let id: string | null = null;
    if (u.hostname.includes('youtu.be')) {
      id = u.pathname.slice(1);
    } else if (u.hostname.includes('youtube.com')) {
      if (u.pathname === '/watch') id = u.searchParams.get('v');
      else if (u.pathname.startsWith('/embed/')) id = u.pathname.split('/')[2];
      else if (u.pathname.startsWith('/shorts/')) id = u.pathname.split('/')[2];
    }
    // rel=0: las sugerencias del final y de la pausa salen del MISMO canal del video (YouTube ya no deja apagarlas del todo);
    // así el pasajero no ve videos de otro canal justo cuando está por comprar. playsinline: en el iPhone se ve dentro de la ficha.
    return id ? `https://www.youtube.com/embed/${encodeURIComponent(id)}?rel=0&playsinline=1` : null;
  } catch {
    return null;
  }
}

// Espejo de la selección (adultos/menores/traslado/fecha) de la card de opción
// actualmente elegida — compartido entre OptionCard, BookingSummary y los puntos
// que abren el checkout, para que todos queden sincronizados entre sí.
interface SelectionPreview {
  adults: number;
  children: number;
  transferQty: number;
  infants: number;
  date?: string;
  // Hotel y habitación elegidos en la tarjeta (si hay traslado): pasan ya cargados al checkout.
  transferHotel?: string;
  transferRoom?: string;
  // true si la cantidad de pasajeros elegida ya no entra en el cupo de la fecha
  // (la propia OptionCard se auto-corrige apenas puede, pero mientras la corrección
  // está en vuelo — o en el caso límite de cupo 0 — hay que bloquear reservar).
  capacityBlocked: boolean;
}

const PixIcon = (
  <svg viewBox="0 0 20 20" fill="none" className="h-4 w-4 shrink-0" aria-hidden>
    <path d="M10 2L18 10L10 18L2 10Z" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
    <circle cx="10" cy="10" r="2" fill="currentColor" />
  </svg>
);

const CreditCardIcon = (
  <svg viewBox="0 0 20 20" fill="none" className="h-5 w-5 shrink-0" aria-hidden>
    <rect x="2" y="5" width="16" height="11" rx="1.8" stroke="currentColor" strokeWidth="1.3" />
    <path d="M2 8.5H18" stroke="currentColor" strokeWidth="1.3" />
    <path d="M4.5 13H8" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
  </svg>
);

export default function ProductPage() {
  useHotels();
  const { slug } = useParams<{ slug: string }>();
  const [searchParams] = useSearchParams();
  const requestedOptionId = searchParams.get('option');
  const { t, i18n } = useTranslation();
  const lang = i18n.resolvedLanguage;
  const exchangeRate = useExchangeRate();

  const [product, setProduct] = useState<ProductDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selectedOptionId, setSelectedOptionId] = useState<number | null>(null);
  // Acordeón de servicios: cuáles están desplegados (hasta dos). Es aparte del servicio ELEGIDO, que es uno solo
  // y es el que alimenta "Tu elección".
  const [openIds, setOpenIds] = useState<number[]>([]);
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [checkoutPaymentMethod, setCheckoutPaymentMethod] = useState<'mercadopago' | 'cash' | 'pix'>('mercadopago');
  const [checkoutPrefill, setCheckoutPrefill] = useState<{ date?: string; adults?: number; children?: number; infants?: number; transferWanted?: boolean; transferHotel?: string; transferRoom?: string }>({});
  // Espejo en vivo de lo que el usuario va marcando en la card de la opción
  // seleccionada (adultos/menores/traslado/fecha) — lo consume "Tu elección" para
  // mostrar el mismo preview sincronizado, y los 3 puntos que abren el checkout
  // (acá, la barra fija mobile) para precargarlo con exactamente lo mismo que se ve.
  const [selectionPreview, setSelectionPreview] = useState<SelectionPreview>({ adults: 1, children: 0, transferQty: 0, infants: 0, capacityBlocked: false });
  const [sellerInfo, setSellerInfo] = useState<SellerPublicInfo | null>(null);
  // La fecha del servicio es obligatoria antes de seguir (13/12). Si se intenta seguir desde
  // "Tu elección" o la barra del celular sin fecha, este contador le avisa a la tarjeta de
  // ESE servicio que muestre el error y se ponga a la vista (la despliega si estaba cerrada). Guarda el id para que
  // elegir después otro servicio no le dispare el mismo aviso.
  const [dateNudge, setDateNudge] = useState<{ optionId: number; n: number } | null>(null);
  const nudgeDate = () => {
    if (selectedOptionId == null) return;
    setOpenIds((ids) => openCard(ids, selectedOptionId));
    setDateNudge((prev) => ({ optionId: selectedOptionId, n: (prev?.n ?? 0) + 1 }));
  };
  const goToOption = (id: number) => {
    // scrollToTarget re-mide la tarjeta en cada cuadro: la anterior se achica y esta se despliega mientras se
    // desplaza la vista, y con un scroll de destino fijo quedaba unos píxeles más abajo (sobre todo en el celular).
    scrollToTarget(document.getElementById(`product-option-${id}`));
  };
  // Si la cuenta no tiene tarjeta habilitada (sellers.card_enabled = false), el único
  // medio que le queda es pago manual -- evita abrir el checkout con Mercado Pago
  // preseleccionado cuando esa opción ni se va a mostrar.
  // También respeta los interruptores globales (admin → Medios de pago): si tarjeta está
  // apagada se preselecciona PIX, y si no queda ningún medio online, pago manual.
  const { cardOn, pixOn } = useOnlinePayments(sellerInfo?.card_enabled);
  const defaultPaymentMethod: 'mercadopago' | 'pix' | 'cash' = cardOn ? 'mercadopago' : pixOn ? 'pix' : 'cash';
  const showCashMethod = sellerInfo?.is_permanent === true;

  useEffect(() => {
    const ref = getStoredRef();
    if (!ref) return;
    api.checkout.sellerInfo(ref)
      .then(setSellerInfo)
      .catch((err) => {
        if (err instanceof ApiError && err.status === 410) clearRef();
        setSellerInfo(null);
      });
  }, []);

  useEffect(() => {
    if (!slug) return;
    let cancelled = false;
    setProduct(null);
    setError(null);
    api.products.bySlug(slug)
      .then((p) => {
        if (cancelled) return;
        setProduct(p);
        const requested = requestedOptionId
          ? p.options.find((o) => String(o.id) === requestedOptionId)
          : null;
        setSelectedOptionId((requested ?? p.options[0])?.id ?? null);
        setOpenIds(initialOpenCards(p.options.map((o) => o.id), requested?.id));
        setDateNudge(null);
      })
      .catch((err: Error) => { if (!cancelled) setError(err.message); });
    return () => { cancelled = true; };
  }, [slug, requestedOptionId]);

  // Vino del selector rápido de la home: una vez que el producto está renderizado
  // (recién ahí existe #product-options en el DOM) hacemos scroll al servicio elegido.
  useEffect(() => {
    if (!product || !requestedOptionId) return;
    const hasRequested = product.options.some((o) => String(o.id) === requestedOptionId);
    if (!hasRequested) return;
    // Doble rAF: esperamos a que el navegador termine de pintar el layout real
    // (imágenes, secciones) antes de calcular la posición del scroll.
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        const target = document.getElementById(`product-option-${requestedOptionId}`)
          ?? document.getElementById('product-options');
        scrollToTarget(target);
      });
    });
  }, [product, requestedOptionId]);


  if (error) {
    return (
      <div className="container-narrow py-20">
        <p className="text-cream/70">{t('product.error')}: {error}</p>
        <Link to="/shows" className="mt-4 inline-block text-gold hover:underline">
          ← {t('product.back_to_list')}
        </Link>
      </div>
    );
  }

  if (!product) {
    return (
      <div className="container-narrow py-20">
        <div className="aspect-[16/10] rounded-lg bg-ink-soft animate-pulse" />
        <div className="mt-8 h-12 w-2/3 rounded bg-ink-soft animate-pulse" />
      </div>
    );
  }

  const longDescription = localized(product, 'long_description', lang);
  const address = localized(product, 'address', lang);
  const videoEmbedUrl = product.video_url ? youtubeEmbedUrl(product.video_url) : null;
  const selectedOption = product.options.find((o) => o.id === selectedOptionId) ?? null;

  return (
    <article className="container-narrow pt-5 pb-10 sm:pt-10 sm:pb-14 md:pt-12 md:pb-12">
      <Link to="/shows" className="text-sm text-gold-soft hover:text-gold">
        ← {t('product.back_to_list')}
      </Link>

      <header className="mt-6 flex items-start justify-between gap-4 flex-wrap">
        <div className="flex items-center gap-3 sm:gap-5 min-w-0">
          {/* Logo de la casa junto al título (13/12). Sin logo cargado, la foto principal. */}
          {(product.logo_url || product.hero_image) && (
            <span className={`shrink-0 h-16 w-16 sm:h-20 sm:w-20 md:h-24 md:w-24 rounded-2xl overflow-hidden border border-gold/30 shadow-lg shadow-black/30 ring-1 ring-inset ring-gold/10 ${
              product.logo_url ? 'bg-ink-soft p-2' : 'bg-ink'
            }`}>
              <FadeImg
                src={product.logo_url ?? product.hero_image ?? ''}
                alt={product.logo_url ? `Logo de ${product.name}` : ''}
                className={`h-full w-full ${product.logo_url ? 'object-contain' : 'object-cover'}`}
              />
            </span>
          )}
          <div className="min-w-0">
            <p className="text-xs uppercase tracking-[0.3em] text-gold-soft">{product.venue_name}</p>
            <h1 className="mt-1.5 md:mt-2 font-display text-[2.1rem] sm:text-5xl md:text-6xl text-cream leading-[1.05]">
              {product.name}
            </h1>
          </div>
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <HouseSwitcher currentSlug={product.slug} />
          <ShareButton
            url={buildShareUrl(`/shows/${product.slug}`, getStoredRef())}
            title={product.name}
            waMessage={t('share.house_message', { link: buildShareUrl(`/shows/${product.slug}`, getStoredRef()) })}
            label={`↗ ${t('share.button')}`}
          />
        </div>
      </header>

      <div className="mt-8 grid lg:grid-cols-[1fr_360px] gap-10">
        <div>
          <div className="mb-10">
            <Carousel
              images={product.images}
              videoEmbedUrl={videoEmbedUrl}
              videoTitle={`Video de ${product.venue_name}`}
            />
          </div>

          {longDescription && (
            <section>
              <h2 className="font-display text-2xl md:text-3xl text-cream">{t('product.about')}</h2>
              <p className="mt-4 text-cream/80 leading-relaxed whitespace-pre-line">
                {longDescription}
              </p>
            </section>
          )}

          <HouseQuickFacts product={product} lang={lang} />

          <section id="product-options" className="mt-8 md:mt-12 scroll-below-header">
            <h2 className="font-display text-2xl md:text-3xl text-cream">{t('product.options_title')}</h2>
            <p className="mt-2 text-cream/60 text-sm">{t('product.options_subtitle')}</p>
            {product.options.length > 1 && <p className="mt-1 text-cream/60 text-sm">{t('product.options_hint')}</p>}

            <HowToBookCard cardOn={cardOn} pixOn={pixOn} showCash={showCashMethod} />

            <div className="mt-6 grid gap-4">
              {product.options.map((opt, i) => (
                <OptionCard
                  key={opt.id}
                  option={opt}
                  productAvailableDays={product.available_days}
                  productChildrenAgeLabel={product.children_age_label}
                  productInfantAgeLabel={product.infant_age_label}
                  // Las fotos de la casa van pasando en cada tarjeta (13/12: antes iba el logo, quieto).
                  // Cada tarjeta arranca en una foto distinta para que no se vean todas iguales.
                  imageUrls={product.images.length > 0
                    ? product.images.map((img) => img.url)
                    : (product.hero_image ? [product.hero_image] : [])}
                  imageStartAt={i}
                  logoUrl={product.logo_url}
                  open={openIds.includes(opt.id)}
                  onToggle={() => {
                    const opening = !openIds.includes(opt.id);
                    setOpenIds(toggleCard(openIds, opt.id));
                    if (!opening) return;
                    // Al abrirla queda elegida y sube hasta quedar justo bajo el menú, aunque arriba se cierre otra.
                    setSelectedOptionId(opt.id);
                    requestAnimationFrame(() => goToOption(opt.id));
                  }}
                  selected={opt.id === selectedOptionId}
                  dateNudge={dateNudge?.optionId === opt.id ? dateNudge.n : 0}
                  // Con dos abiertas, tocar adentro de la otra la elige sin mover la pantalla.
                  onSelect={() => setSelectedOptionId(opt.id)}
                  onPreviewChange={setSelectionPreview}
                  onBook={(pax) => {
                    setSelectedOptionId(opt.id);
                    setCheckoutPaymentMethod(defaultPaymentMethod);
                    setCheckoutPrefill({ date: pax.date, adults: pax.adults, children: pax.children, infants: pax.infants, transferWanted: pax.transferQty > 0, transferHotel: pax.transferHotel, transferRoom: pax.transferRoom });
                    setCheckoutOpen(true);
                  }}
                  lang={lang}
                />
              ))}
            </div>
          </section>

          {address && (
            <section id="house-map" className="mt-8 md:mt-12 scroll-below-header">
              <h2 className="font-display text-xl md:text-2xl text-cream">{t('product.location')}</h2>
              <p className="mt-3 text-sm text-cream/70">📍 {address}</p>
              <div className="mt-4 rounded-lg overflow-hidden border border-gold/15">
                <iframe
                  title={`Mapa de ${product.venue_name}`}
                  src={`https://www.google.com/maps?q=${encodeURIComponent(`${product.venue_name}, ${address}, Buenos Aires, Argentina`)}&output=embed`}
                  width="100%"
                  height="280"
                  style={{ border: 0 }}
                  loading="lazy"
                  referrerPolicy="no-referrer-when-downgrade"
                />
              </div>
            </section>
          )}
        </div>

        <aside className="lg:sticky lg:top-24 lg:self-start space-y-4">
          <BookingSummary
            product={product}
            option={selectedOption}
            sellerInfo={sellerInfo}
            preview={selectionPreview}
            onGoToOption={() => {
              if (selectedOptionId == null) return;
              setOpenIds((ids) => openCard(ids, selectedOptionId));
              requestAnimationFrame(() => goToOption(selectedOptionId));
            }}
            onBook={(method) => {
              if (!selectionPreview.date) { nudgeDate(); return; }
              setCheckoutPaymentMethod(method);
              setCheckoutPrefill({
                date: selectionPreview.date,
                adults: selectionPreview.adults,
                children: selectionPreview.children,
                infants: selectionPreview.infants,
                transferWanted: selectionPreview.transferQty > 0,
                transferHotel: selectionPreview.transferHotel,
                transferRoom: selectionPreview.transferRoom,
              });
              setCheckoutOpen(true);
            }}
          />
        </aside>
      </div>

      {/* Barra de reserva fija — solo mobile/tablet (el aside ya es sticky desde lg).
          Sin ella, en mobile había que scrollear hasta el resumen para reservar. */}
      {selectedOption && !checkoutOpen && (
        <div
          // Pegada a la navegación inferior (61 px, con su borde, + el mismo margen de los iPhone que usa ella) y más fina: antes
          // quedaba separada y pesaba demasiado sobre el contenido.
          className="md:hidden fixed inset-x-0 z-40 border-t border-gold/15 bg-[#05070d] px-4 py-1.5 flex items-center justify-between gap-3"
          style={{ bottom: 'calc(61px + env(safe-area-inset-bottom, 0px) * 0.6)' }}
        >
          <div className="min-w-0">
            <p className="text-[11px] leading-tight text-cream/45 truncate">{localized(selectedOption, 'name', lang)}</p>
            {(() => {
              const { totalUsd } = computeBookingTotals(
                selectedOption, selectionPreview.adults, selectionPreview.children, selectionPreview.transferQty,
                selectedOption.price_child_usd != null,
                selectionPreview.infants,
                zoneForHotel(selectionPreview.transferHotel ?? ''),
              );
              return (
                <p className="font-display text-base text-gold leading-tight">
                  {usd(totalUsd)}
                  {exchangeRate != null && (
                    <span className="ml-1.5 text-[11px] font-sans text-cream/35">
                      · {ars(totalUsd * exchangeRate)}
                    </span>
                  )}
                </p>
              );
            })()}
          </div>
          <button
            type="button"
            disabled={selectionPreview.capacityBlocked}
            onClick={() => {
              if (!selectionPreview.date) { nudgeDate(); return; }
              setCheckoutPaymentMethod(defaultPaymentMethod);
              setCheckoutPrefill({
                date: selectionPreview.date,
                adults: selectionPreview.adults,
                children: selectionPreview.children,
                infants: selectionPreview.infants,
                transferWanted: selectionPreview.transferQty > 0,
                transferHotel: selectionPreview.transferHotel,
                transferRoom: selectionPreview.transferRoom,
              });
              setCheckoutOpen(true);
            }}
            className="btn-primary shrink-0 px-4 py-1.5 text-[13px] disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {t('product.book_cta')}
          </button>
        </div>
      )}

      {checkoutOpen && selectedOption && (
        <CheckoutForm
          product={product}
          option={selectedOption}
          onClose={() => setCheckoutOpen(false)}
          initialPaymentMethod={checkoutPaymentMethod}
          showCash={sellerInfo?.is_permanent === true}
          showCard={sellerInfo?.card_enabled !== false}
          initialDate={checkoutPrefill.date}
          initialAdults={checkoutPrefill.adults}
          initialChildren={checkoutPrefill.children}
          initialInfants={checkoutPrefill.infants}
          initialTransferWanted={checkoutPrefill.transferWanted}
          initialTransferHotel={checkoutPrefill.transferHotel}
          initialTransferRoom={checkoutPrefill.transferRoom}
        />
      )}
    </article>
  );
}

function formatShortDate(iso: string): string {
  const raw = new Date(`${iso}T00:00:00`).toLocaleDateString('es-AR', { weekday: 'short', day: 'numeric', month: 'short' });
  return raw.charAt(0).toUpperCase() + raw.slice(1);
}

function OptionCard({
  option, productAvailableDays, productChildrenAgeLabel, productInfantAgeLabel, imageUrls, imageStartAt, logoUrl, open, onToggle, selected, dateNudge, onSelect, onPreviewChange, onBook, lang,
}: {
  option: ProductOption;
  productAvailableDays: number[];
  productChildrenAgeLabel: string | null;
  productInfantAgeLabel: string | null;
  imageUrls: string[];
  imageStartAt: number;
  logoUrl: string | null;
  // Desplegada o cerrada (acordeón). Cerrada muestra solo logo, nombre y precios; lo ya cargado no se pierde al cerrarla.
  open: boolean;
  onToggle: () => void;
  selected: boolean;
  // Cambia cuando se quiso seguir sin fecha desde afuera de la tarjeta (ver dateNudge en ProductPage).
  dateNudge: number;
  onSelect: () => void;
  // Reporta la selección de ESTA card (adultos/menores/traslado/fecha) al padre —
  // pero solo mientras esté seleccionada, para que "Tu elección" y el checkout
  // reflejen siempre exactamente lo que se ve acá.
  onPreviewChange: (preview: SelectionPreview) => void;
  onBook: (pax: { adults: number; children: number; transferQty: number; infants: number; date?: string; transferHotel?: string; transferRoom?: string }) => void;
  lang: string | undefined;
}) {
  const { t } = useTranslation();
  const exchangeRate = useExchangeRate();
  const name = localized(option, 'name', lang);
  const description = localized(option, 'description', lang);
  const includes = localizedArray(option, 'includes', lang);
  const pickup = localized(option, 'pickup_window', lang);
  const dinner = localized(option, 'dinner_time', lang);
  const show = localized(option, 'show_time', lang);
  const showChildPrice = option.price_child_usd != null;
  const hasTimes = Boolean(pickup || dinner || show);
  const [menuOpen, setMenuOpen] = useState(false);

  // Preview de gasto: el usuario ajusta acá mismo cantidad de adultos/menores/traslado
  // y ve el precio total recalcularse en vivo, sin tener que abrir el checkout.
  const [adults, setAdults] = useState(1);
  const [children, setChildren] = useState(0);
  const [infants, setInfants] = useState(0);
  // Solo aplica cuando transfer_mode === 'optional': el cliente decide con un
  // Sí/No si quiere sumar el traslado (con costo) o no, arranca en "No" para no
  // sorprender con un cargo que no pidió. 'included' no pregunta nada (va gratis
  // para todos); 'none' no tiene traslado.
  // 'included' arranca en Sí (igual que el checkout): el pasajero puede decir que no lo necesita.
  const [transferWanted, setTransferWanted] = useState(option.transfer_mode === 'included');
  // Hotel y habitación se eligen acá mismo (13/12): antes el cliente marcaba "Sí, traslado" y no
  // sabía qué pasaba después. Pasan ya cargados al formulario final.
  const [transferHotel, setTransferHotel] = useState('');
  const [transferRoom, setTransferRoom] = useState('');
  useHotels();
  const transferZone = zoneForHotel(transferHotel);
  const totalPax = adults + children;
  // El traslado, cuando se suma, es siempre todo o nada: todos los pax de la
  // reserva (adultos + menores) — no puede haber menos ni más traslado que
  // pasajeros. Los infantes se cobran aparte en computeBookingTotals, pero también
  // ocupan lugar en el vehículo.
  const transferQty = option.transfer_mode !== 'none' && transferWanted ? totalPax : 0;
  const { totalUsd, transferUsd, infantTransferUsd } = useMemo(
    () => computeBookingTotals(option, adults, children, transferQty, showChildPrice, infants, transferZone),
    [option, adults, children, transferQty, showChildPrice, infants, transferZone],
  );
  const totalArs = exchangeRate != null ? Math.round(totalUsd * exchangeRate) : null;
  // Desglose para que el cliente vea exactamente qué compone el total (pasajeros +
  // traslado), en vez de un único número sin explicación.
  const adultsUsd = round2(option.price_adult_usd * adults);
  const childrenUsd = showChildPrice ? round2((option.price_child_usd ?? 0) * children) : 0;
  // Acá todavía no se eligió hotel (eso pasa recién en el checkout) — si la casa
  // distingue precio por zona, el total es solo un estimado con el precio base.
  const zoneRange = transferPriceRange(option);

  // Selector de fecha + disponibilidad en vivo, directo en la card (reemplaza al viejo
  // botón "Verificar disponibilidad" que abría un modal aparte): se abre un popover con
  // el mismo calendario del checkout, y al elegir un día habilitado (el propio calendario
  // ya deshabilita los sin cupo) se cierra solo y el trigger queda mostrando la fecha con
  // el semáforo de disponibilidad en verde/ámbar.
  const [dateOpen, setDateOpen] = useState(false);
  const [selectedDate, setSelectedDate] = useState<string | undefined>(undefined);
  const dateFieldRef = useRef<HTMLDivElement>(null);
  const [dateError, setDateError] = useState(false);
  // Cerrar la tarjeta también cierra su calendario: si no, al reabrirla aparecería desplegado.
  useEffect(() => { if (!open) setDateOpen(false); }, [open]);
  const dateModal = useIsPhone();
  // Sin fecha no se sigue: se lleva a la persona hasta el aviso rojo de "falta la fecha". NO se abre el calendario
  // solo (18/12): quien tocó "Reservar" no entiende por qué le aparece un calendario; primero tiene que ver QUÉ falta,
  // y recién ahí toca el campo de fecha y lo abre ella.
  const askForDate = () => {
    setDateError(false);
    setDateOpen(false);
    requestAnimationFrame(() => {
      setDateError(true);
      scrollToTarget(dateFieldRef.current);
    });
  };
  useEffect(() => {
    if (dateNudge > 0 && selected) askForDate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dateNudge]);
  useEffect(() => {
    if (!dateOpen || !dateModal) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = prev; };
  }, [dateOpen, dateModal]);
  useEffect(() => {
    if (!dateOpen) return;
    const handler = (e: MouseEvent) => {
      const el = e.target as Element;
      // El calendario del celular vive en un portal fuera de la tarjeta: tocarlo no es "tocar afuera".
      if (el.closest?.('[data-date-popover]')) return;
      if (dateFieldRef.current && !dateFieldRef.current.contains(el)) setDateOpen(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [dateOpen]);

  // Cupo REAL de esta opción para la fecha ELEGIDA — se re-verifica cada vez que cambia. Sin fecha elegida no se
  // consulta nada (14/12): antes se validaba contra hoy por default y, pasado el horario límite, el cliente veía un
  // cartel rojo sin haber tocado ninguna fecha. Si al llegar la respuesta la cantidad ya cargada de pasajeros no
  // entra, se recorta sola (mismo criterio que CheckoutForm).
  const [dateCapacity, setDateCapacity] = useState<{ remaining: number; status: string; reason?: string } | null>(null);
  const [cutoffTime, setCutoffTime] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    setDateCapacity(null);
    if (!selectedDate) return;
    api.availability.remainingForDate(option.id, selectedDate)
      .then((d) => {
        if (cancelled) return;
        setDateCapacity({ remaining: d.remaining, status: d.status, reason: d.reason });
        const total = adults + children;
        if (d.remaining < total && d.status !== 'closed') {
          const newAdults = Math.max(1, Math.min(adults, d.remaining));
          setAdults(newAdults);
          setChildren(Math.max(0, d.remaining - newAdults));
        }
        if (d.reason === 'cutoff') api.settings.bookingCutoff().then((c) => { if (!cancelled) setCutoffTime(c.time); }).catch(() => {});
      })
      .catch(() => {});
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [option.id, selectedDate]);

  const remaining = dateCapacity?.remaining ?? null;
  const maxAdults = remaining != null ? Math.min(20, Math.max(1, remaining - children)) : 20;
  const maxChildren = remaining != null ? Math.min(20, Math.max(0, remaining - adults)) : 20;
  // Caso límite: cupo 0 pero el mínimo de 1 adulto no se puede bajar más — no hay
  // forma de que este pedido entre en esta fecha, hay que avisar y no dejar reservar.
  const dateOverCapacity = remaining != null && remaining < totalPax;
  const dateBlocked = dateOverCapacity || dateCapacity?.status === 'full' || dateCapacity?.status === 'closed';

  // Mientras esta card esté seleccionada, cualquier cambio acá (steppers o fecha) se
  // refleja en vivo en "Tu elección" y queda listo para precargar el checkout —
  // incluida la primera vez que se selecciona, para que arranque ya sincronizada.
  useEffect(() => {
    if (selected) {
      onPreviewChange({
        adults, children, transferQty, infants, date: selectedDate, capacityBlocked: dateBlocked,
        transferHotel: transferQty > 0 ? transferHotel : undefined,
        transferRoom: transferQty > 0 ? transferRoom : undefined,
      });
    }
  }, [selected, adults, children, transferQty, infants, selectedDate, dateBlocked, transferHotel, transferRoom, onPreviewChange]);

  // Al pasar a OTRO servicio se resetea esta card a sus valores por default — si no,
  // queda "colgada" con lo último que se marcó acá y confunde: el usuario podría
  // pensar que esos adultos/menores/fecha siguen aplicando a la opción que ve ahora.
  useEffect(() => {
    if (!selected) {
      setAdults(1);
      setChildren(0);
      setInfants(0);
      setTransferWanted(option.transfer_mode === 'included');
      setTransferHotel('');
      setTransferRoom('');
      setSelectedDate(undefined);
      setDateError(false);
    }
  }, [selected]);

  // Qué le falta para seguir: primero la fecha, después el hotel si pidió traslado.
  const needsHotel = transferQty > 0 && !transferHotel;
  const readyToContinue = Boolean(selectedDate) && !dateBlocked && !needsHotel;
  const nextStepHint = !selectedDate ? t('product.next_pick_date') : needsHotel ? t('product.next_pick_hotel') : '';

  const stepperCount = 3 + (showChildPrice ? 1 : 0);
  // Siempre 2 por fila, incluso en mobile (adultos+menores en una fila, traslado+fecha
  // en la siguiente) — antes cada uno ocupaba su propia fila y el contenedor se hacía
  // demasiado alto en mobile. En pantallas más anchas se abre a 3/4 si hay lugar.
  const stepperGridClass = stepperCount === 5 ? 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-5'
    : stepperCount === 4 ? 'grid-cols-2 lg:grid-cols-4'
    : stepperCount === 3 ? 'grid-cols-2 sm:grid-cols-3' : 'grid-cols-2';

  return (
    <div
      id={`product-option-${option.id}`}
      data-selected={selected}
      className={`scroll-below-header text-left rounded-lg border transition ${
        selected
          // Tinte dorado sobre fondo SÓLIDO: con bg-gold/5 solo, se veían las chispas del fondo
          // (NightSky) a través de la tarjeta elegida.
          ? 'border-gold/70 bg-ink-soft bg-gradient-to-b from-gold/5 to-gold/5 ring-1 ring-gold/40'
          : 'border-gold/10 bg-ink-soft hover:border-gold/30'
      }`}
    >
      <div
        role="button"
        tabIndex={0}
        aria-expanded={open}
        aria-controls={`product-option-body-${option.id}`}
        onClick={onToggle}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onToggle(); } }}
        className="flex flex-wrap sm:flex-nowrap items-center gap-x-3 sm:gap-x-4 gap-y-3 rounded-lg p-4 sm:px-5 cursor-pointer select-none"
      >
        {(logoUrl || imageUrls.length > 0) && (
          <span className={`shrink-0 h-14 w-14 overflow-hidden rounded-xl border border-gold/30 ring-1 ring-inset ring-gold/10 bg-ink ${logoUrl ? 'p-1.5' : ''}`}>
            <FadeImg src={logoUrl ?? imageUrls[0]} alt="" className={`h-full w-full ${logoUrl ? 'object-contain' : 'object-cover'}`} />
          </span>
        )}
        <div className="min-w-0 flex-1">
          <h3 className="font-display text-xl sm:text-2xl leading-tight text-cream">{name}</h3>
          <p className="mt-1 text-xs text-gold-soft">{t(open ? 'product.option_close' : 'product.option_open')}</p>
        </div>
        {/* Precios siempre a la vista, también con la tarjeta cerrada: adulto y menor, en dólares y en pesos, para
            comparar servicios de un vistazo. En el celular van en una fila debajo del título. */}
        <div className="order-3 sm:order-none w-full sm:w-auto shrink-0 flex gap-2 sm:text-right">
          <div className="flex-1 sm:flex-none rounded-lg border border-gold/25 bg-gold/5 px-3 py-1.5">
            <p className="text-[10px] uppercase tracking-wider text-cream/50">{t('product.price_adult')}</p>
            <div className="flex flex-wrap items-baseline gap-x-2 sm:block">
              <p className="font-display text-xl text-gold leading-tight whitespace-nowrap">{usd(option.price_adult_usd)}</p>
              {exchangeRate != null && (
                <p className="text-[11px] text-cream/50 whitespace-nowrap">{ars(option.price_adult_usd * exchangeRate)}</p>
              )}
            </div>
          </div>
          {showChildPrice && (
            <div className="flex-1 sm:flex-none rounded-lg border border-gold/15 bg-ink/30 px-3 py-1.5">
              <p className="text-[10px] uppercase tracking-wider text-cream/50">
                {t('product.price_child')}{productChildrenAgeLabel ? ` · ${productChildrenAgeLabel}` : ''}
              </p>
              <div className="flex flex-wrap items-baseline gap-x-2 sm:block">
                <p className="font-display text-lg text-gold-soft leading-tight whitespace-nowrap">{usd(option.price_child_usd)}</p>
                {exchangeRate != null && (
                  <p className="text-[11px] text-cream/50 whitespace-nowrap">{ars((option.price_child_usd ?? 0) * exchangeRate)}</p>
                )}
              </div>
            </div>
          )}
        </div>
        <ChevronDown
          className={`order-2 sm:order-none h-5 w-5 shrink-0 text-gold transition-transform motion-reduce:transition-none ${open ? 'rotate-180' : ''}`}
          strokeWidth={2}
          aria-hidden
        />
      </div>

      {open && (
      <Collapse overflowWhenOpen>
      <div id={`product-option-body-${option.id}`} className="border-t border-gold/10 px-4 pb-4 pt-4 sm:px-5 sm:pb-5" onClick={() => { if (!selected) onSelect(); }}>
      <div className="flex flex-wrap items-start gap-x-4 gap-y-3">
        {imageUrls.length > 0 && (
          <CardSlideshow
            urls={imageUrls}
            startAt={imageStartAt}
            className="h-24 w-36 sm:h-28 sm:w-40 shrink-0 rounded-md border border-gold/10 bg-ink/40"
          />
        )}
        <div className="min-w-0 flex-1">
          {description && <p className="text-xs text-cream/70">{description}</p>}
          {(option.has_dinner || option.transfer_mode !== 'none') && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {option.has_dinner && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] border border-amber-700/40 bg-amber-900/20 text-amber-300">
                  🍽 {t('product.dinner_included')}
                </span>
              )}
              {option.transfer_mode === 'included' && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] border border-sky-700/40 bg-sky-900/20 text-sky-300">
                  🚐 {t('product.transfer_included')}
                </span>
              )}
              {option.transfer_mode === 'optional' && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] border border-sky-700/40 bg-sky-900/10 text-sky-300/80">
                  🚐 {t('product.transfer_optional')}
                </span>
              )}
            </div>
          )}
        </div>
      </div>

      {hasTimes && (
        <div className="mt-4 rounded-lg border border-gold/10 bg-ink/30 px-3 py-2 flex flex-wrap gap-x-5 gap-y-1.5 text-xs text-cream/60">
          {pickup && <span>🚐 {pickup}</span>}
          {dinner && <span>🍽 {dinner}</span>}
          {show && <span>🎭 {show}</span>}
        </div>
      )}

      {option.available_days.length > 0 && (
        <div className="mt-3 flex items-center gap-1.5 flex-wrap">
          <span className="text-[10px] text-cream/35 uppercase tracking-wider mr-1">{t('product.days_available')}</span>
          {[1, 2, 3, 4, 5, 6, 7].map((d) => (
            <span
              key={d}
              className={`text-[10px] px-1.5 py-0.5 rounded font-mono font-medium ${
                option.available_days.includes(d) && productAvailableDays.includes(d)
                  ? 'bg-gold/20 text-gold border border-gold/30'
                  : 'bg-ink/40 text-cream/15 border border-cream/10'
              }`}
            >
              {t(`product.day_${d}`)}
            </span>
          ))}
        </div>
      )}

      {includes.length > 0 && (
        <div className="mt-4">
          <p className="text-[10px] uppercase tracking-wider text-cream/35 mb-1.5">{t('product.includes_title')}</p>
          <ul className="space-y-1">
            {includes.map((it, i) => (
              <li key={i} className="text-sm text-cream/75 flex gap-2">
                <span className="text-gold mt-0.5">✓</span>
                {/* Viene sanitizado del backend (solo negrita/cursiva/subrayado, sin
                    atributos) — ver api/src/lib/sanitizeHtml.ts. */}
                <span dangerouslySetInnerHTML={{ __html: it }} />
              </li>
            ))}
          </ul>
        </div>
      )}

      {option.menu && option.menu.content_html && (
        // Siempre arranca cerrado: el contenido de un menú puede ser largo
        // (varios cursos y platos) y no queremos alargar la card por defecto.
        <div className="mt-4">
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); setMenuOpen((v) => !v); }}
            className="cursor-pointer flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-gold-soft hover:text-gold"
          >
            <span className={`transition-transform ${menuOpen ? 'rotate-90' : ''}`}>▸</span>
            {t('product.menu_view')}
          </button>
          {menuOpen && (
            <Collapse className="mt-2">
              <MenuBlock menu={option.menu} />
            </Collapse>
          )}
        </div>
      )}

      <p className="mt-5 text-[11px] uppercase tracking-widest text-gold-soft">{t('product.build_booking')}</p>
      {/* Preview de gasto: ancho completo debajo del header (no al costado de la
          imagen) para que los steppers tengan lugar de sobra en mobile — cada uno
          en su propia fila angosta en vez de comprimirse en columnas rotas. */}
      <div
        className="mt-2 rounded-lg border border-gold/15 bg-gold/5 p-3"
        onClick={(e) => { e.stopPropagation(); if (!selected) onSelect(); }}
        // Escribir en el buscador de hotel o la habitación no puede "apretar" la tarjeta (Espacio/Enter).
        onKeyDown={(e) => e.stopPropagation()}
      >
        <div className={`grid ${stepperGridClass} gap-2`}>
          <NumberStepper
            bare label={t('checkout.adults')} value={adults} min={1} max={maxAdults} onChange={setAdults}
            cappedMessage={t('checkout.capacity_max_reached')}
            decrementLabel="menos" incrementLabel="más"
          />
          {showChildPrice && (
            <NumberStepper
              bare
              label={`${t('product.children')}${productChildrenAgeLabel ? ` (${productChildrenAgeLabel})` : ''}`}
              value={children} min={0} max={maxChildren} onChange={setChildren}
              cappedMessage={t('checkout.capacity_max_reached')}
              decrementLabel="menos" incrementLabel="más"
            />
          )}
          <NumberStepper
            bare
            label={`${t('checkout.infants')}${productInfantAgeLabel ? ` (${productInfantAgeLabel})` : ''}`}
            value={infants} min={0} max={20} onChange={setInfants}
            decrementLabel="menos" incrementLabel="más"
          />
          <div className="relative scroll-below-header" ref={dateFieldRef}>
            <span className="block text-xs text-cream/80 mb-1">{t('checkout.service_date')}</span>
            <button
              type="button"
              data-date-trigger
              onClick={(e) => { e.stopPropagation(); setDateOpen((v) => !v); }}
              className={`w-full flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-sm transition ${
                dateBlocked || (dateError && !selectedDate)
                  ? 'border-bordeaux-light/50 bg-bordeaux-deep/10 text-bordeaux-light'
                  : selectedDate && remaining != null
                    ? 'border-emerald-500/40 bg-emerald-500/5 text-emerald-400'
                    : 'border-gold/25 bg-ink/40 text-cream hover:border-gold/50'
              }`}
            >
              <span aria-hidden>{dateBlocked ? '⚠' : '📅'}</span>
              <span className="flex-1 text-left truncate">
                {selectedDate ? formatShortDate(selectedDate) : t('product.pick_date')}
              </span>
              {!dateBlocked && selectedDate && remaining != null && <span aria-hidden>✓</span>}
            </button>
            {dateError && !selectedDate && (
              <p role="alert" className="mt-1 text-[11px] font-medium text-bordeaux-light">⚠ {t('product.date_required')}</p>
            )}
            {dateBlocked && (
              <p role="alert" className="mt-1 text-[11px] text-bordeaux-light">
                {dateCapacity?.reason === 'cutoff'
                  ? (cutoffTime ? t('product.cutoff_today', { time: cutoffTime }) : t('checkout.date_closed_cutoff'))
                  : dateOverCapacity ? t('product.no_capacity_for_pax') : t('checkout.capacity_max_reached')}
              </p>
            )}

            {dateOpen && (() => {
              const calendario = (
                <AvailabilityCalendar
                  optionId={option.id}
                  value={selectedDate ?? ''}
                  currentDate=""
                  onChange={(d) => { setSelectedDate(d); setDateOpen(false); setDateError(false); }}
                  pax={totalPax}
                  allowCutoffDay
                  compact={!dateModal}
                />
              );
              // Celular (17/12): el calendario ya no es un cuadro suelto dentro de la tarjeta (se salía por la derecha
              // y obligaba a hacer zoom): se abre CENTRADO, en una ventana a todo el ancho útil, sobre un fondo oscuro.
              // Va en un portal a <body> para que ningún contenedor de la tarjeta lo recorte ni lo desplace.
              if (dateModal) {
                return createPortal(
                  <div
                    data-date-popover
                    className="fixed inset-0 z-[60] flex items-center justify-center bg-ink/85 backdrop-blur-sm p-4 animate-modal-backdrop"
                    onClick={(e) => { e.stopPropagation(); setDateOpen(false); }}
                  >
                    <BackClose onClose={() => setDateOpen(false)} />
                    <div
                      role="dialog"
                      aria-modal="true"
                      aria-label={t('checkout.service_date')}
                      className="relative w-full max-w-sm max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-2xl border border-gold/25 bg-ink-soft p-4 pt-14 shadow-2xl shadow-black/60 animate-modal-panel"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <ModalClose onClose={() => setDateOpen(false)} />
                      <p className="absolute left-4 top-4 right-16 text-sm font-semibold text-cream leading-9 truncate">
                        {t('checkout.service_date')}
                      </p>
                      {calendario}
                    </div>
                  </div>,
                  document.body,
                );
              }
              return (
                <div
                  data-date-popover
                  className="absolute z-20 mt-1 w-72 max-w-[80vw] rounded-lg bg-ink-soft shadow-xl shadow-black/40"
                  onClick={(e) => e.stopPropagation()}
                >
                  {calendario}
                </div>
              );
            })()}
          </div>
        </div>

        {option.transfer_mode === 'optional' && (
          <p className="mt-2 text-[11px] text-cream/40 italic">{t('product.infant_transfer_note')}</p>
        )}

        {/* Traslado con hotel y habitación, acá mismo (13/12): mismo componente que el checkout. */}
        {option.transfer_mode !== 'none' && (
          <div className="mt-2.5">
            <TransferSection
              totalPax={totalPax + infants}
              hotel={transferHotel}
              room={transferRoom}
              onHotelChange={setTransferHotel}
              onRoomChange={setTransferRoom}
              pickupWindow={pickup}
              lang={lang === 'en' || lang === 'pt' ? lang : 'es'}
              included={option.transfer_mode === 'included'}
              wanted={transferWanted}
              onWantedChange={(v) => { setTransferWanted(v); if (!v) { setTransferHotel(''); setTransferRoom(''); } }}
              pricePerPax={transferUnitPrice(option, transferZone)}
              hasZonePricing={zoneRange.hasZonePricing}
              zonePrices={{ centro: option.transfer_price_usd, palermo: option.transfer_price_usd_palermo }}
              zone={transferZone}
            />
          </div>
        )}

        {/* Desglose del total: para que quede claro qué compone el precio (pasajeros
            y traslado), no solo el número final. */}
        <div className="mt-2.5 pt-2 border-t border-gold/10 space-y-1">
          <div className="flex items-center justify-between text-xs text-cream/60">
            <span>{t('checkout.adults')} ({adults} × {usd(option.price_adult_usd)})</span>
            <span className="text-cream/80">{usd(adultsUsd)}</span>
          </div>
          {showChildPrice && children > 0 && (
            <div className="flex items-center justify-between text-xs text-cream/60">
              <span>{t('product.children')} ({children} × {usd(option.price_child_usd)})</span>
              <span className="text-cream/80">{usd(childrenUsd)}</span>
            </div>
          )}
          {transferUsd > 0 && (
            <div className="flex items-center justify-between text-xs text-cream/60">
              <span>
                {t('checkout.transfer')} ({transferQty + (infantTransferUsd > 0 ? infants : 0)} × USD {zoneRange.hasZonePricing && !transferHotel ? `${t('product.transfer_from')} ${formatAmount(zoneRange.min)}` : formatAmount(transferUnitPrice(option, transferZone))})
              </span>
              <span className="text-cream/80">+ {usd(round2(transferUsd + infantTransferUsd))}</span>
            </div>
          )}
          {transferUsd > 0 && zoneRange.hasZonePricing && !transferHotel && (
            <p className="text-[10px] text-cream/40 italic">{t(transferZoneNote(option).key, transferZoneNote(option).params)}</p>
          )}
          {option.transfer_mode === 'included' && transferWanted && (
            <div className="flex items-center justify-between text-xs text-cream/60">
              <span>{t('checkout.transfer')} ({totalPax} pax)</span>
              <span className="text-emerald-400">{t('product.transfer_included_free')}</span>
            </div>
          )}
          {option.transfer_mode === 'included' && transferWanted && (
            <p className="text-[10px] text-cream/40 italic">{t('product.transfer_included_note')}</p>
          )}
        </div>

        <div className="mt-2 pt-2 border-t border-gold/10 flex items-end justify-between gap-3">
          <p className="text-[11px] text-cream/50">
            {transferUsd > 0 && zoneRange.hasZonePricing && !transferHotel
              ? `${t('checkout.total')} (${t('product.transfer_from')})`
              : t('checkout.total')}
          </p>
          <div className="text-right shrink-0">
            <p className="text-3xl font-display text-gold leading-tight">{usd(totalUsd)}</p>
            {totalArs != null && (
              <p className="text-xs text-cream/40">{ars(totalArs)}</p>
            )}
          </div>
        </div>

        {/* Botón para seguir, pegado al total (13/12): muchos armaban la reserva acá y no veían el botón,
            que estaba al final de la tarjeta. Cuando ya está todo elegido, el cartel lo señala. */}
        <div className="mt-3">
          {selected && !dateBlocked && (
            <p className={`mb-2 text-center text-xs ${readyToContinue ? 'text-emerald-400 font-medium' : 'text-gold-soft'}`}>
              {readyToContinue ? `✓ ${t('product.ready_hint')}` : nextStepHint}
            </p>
          )}
          <div className="relative">
            {selected && readyToContinue && (
              <span aria-hidden className="pointer-events-none absolute -inset-1 rounded-2xl border-2 border-gold animate-hint-glow" />
            )}
            <button
              type="button"
              disabled={dateBlocked}
              onClick={(e) => {
                e.stopPropagation();
                if (!selectedDate) { if (!selected) onSelect(); askForDate(); return; }
                onBook({
                  adults, children, transferQty, infants, date: selectedDate,
                  transferHotel: transferQty > 0 ? transferHotel : undefined,
                  transferRoom: transferQty > 0 ? transferRoom : undefined,
                });
              }}
              className="relative w-full btn-primary text-base py-3 disabled:opacity-40 disabled:cursor-not-allowed"
            >
              {t('product.continue_booking')} <span aria-hidden>→</span>
            </button>
          </div>
          <p className="mt-1.5 text-center text-[11px] text-cream/45">{t('product.next_step_note')}</p>
        </div>
      </div>
      </div>
      </Collapse>
      )}
    </div>
  );
}

// Card de incentivo al lado del título de opciones — 3 pasos simples para bajar
// la fricción de reservar justo donde el cliente está por elegir una opción.
function HowToBookCard({ cardOn, pixOn, showCash }: { cardOn: boolean; pixOn: boolean; showCash: boolean }) {
  const { t, i18n } = useTranslation();
  // El paso 3 depende de qué medios tiene habilitados esta cuenta puntual
  // (sellers.card_enabled / is_permanent) -- nunca hay que nombrar un medio que
  // después no aparece como opción real en el selector de pago.
  const step3Text = howToBookStep3(t, i18n.language, { cardOn, pixOn }, showCash);
  return (
    <div className="mt-5 rounded-lg border border-gold/20 bg-gold/5 p-4 sm:p-5">
      <div className="flex flex-col sm:flex-row sm:items-center gap-4 sm:gap-0 sm:divide-x sm:divide-gold/15">
        {[1, 2, 3].map((step) => (
          <div key={step} className="flex items-start gap-2.5 sm:flex-1 sm:px-4 sm:first:pl-0 sm:last:pr-0">
            <span className="shrink-0 mt-0.5 h-5 w-5 rounded-full bg-gold/20 text-gold text-[11px] font-medium flex items-center justify-center">
              {step}
            </span>
            <span className="text-sm text-cream/75 leading-snug">
              {step === 3 ? step3Text : t(`product.how_to_book_step${step}`)}
            </span>
          </div>
        ))}
      </div>
      <p className="mt-3 text-center text-[11px] text-cream/40">⚡ {t('product.how_to_book_note')}</p>
    </div>
  );
}

// Card compacta de info de la casa, debajo del resumen de reserva — para que el
// cliente vea de un vistazo días/horarios, ubicación y servicios incluidos sin
// tener que bajar hasta las secciones completas (que siguen existiendo más abajo).
function HouseQuickFacts({ product, lang }: { product: ProductDetail; lang: string | undefined }) {
  const { t } = useTranslation();
  const scheduleLines = buildHouseScheduleLines(product);
  const neighborhood = localized(product, 'neighborhood', lang);
  const address = localized(product, 'address', lang);
  // Esta sección es "Servicios incluidos" — un traslado opcional (con costo) no
  // cuenta acá, solo el que ya viene incluido en el precio sin cargo extra.
  const anyTransfer = product.options.some((o) => o.transfer_mode === 'included');
  // El listado de hoteles, en cambio, es relevante apenas hay traslado disponible
  // (incluido u opcional): el cliente quiere saber si lo cubrimos antes de reservar,
  // más allá de si lo paga aparte o no.
  const anyTransferAvailable = product.options.some((o) => o.transfer_mode !== 'none');
  const hasDays = product.available_days.length > 0;

  if (!hasDays && scheduleLines.length === 0 && !neighborhood && !address && !anyTransfer && !anyTransferAvailable) return null;

  const tile = 'rounded-xl border border-gold/15 bg-ink-soft p-4 flex gap-3 items-start';
  const iconBox = 'flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-gold/30 bg-gold/10 text-gold';

  // 13/12: pasó de la columna del costado a debajo de "Sobre la experiencia", en mosaicos, para
  // que la info de la casa se vea completa apenas se baja del carrusel.
  return (
    <section className="mt-8 md:mt-10 scroll-below-header" aria-labelledby="house-info-title">
      <h2 id="house-info-title" className="font-display text-2xl md:text-3xl text-cream">{t('product.house_info_title')}</h2>
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        {(hasDays || scheduleLines.length > 0) && (
          <div className={tile}>
            <span className={iconBox}><CalendarDays className="h-[18px] w-[18px]" strokeWidth={1.8} aria-hidden /></span>
            <div className="min-w-0">
              <p className="text-[11px] uppercase tracking-wider text-gold-soft mb-1.5">{t('product.schedule')}</p>
              {hasDays && (
                <div className="flex flex-wrap gap-1 mb-1.5">
                  {[1, 2, 3, 4, 5, 6, 7].map((d) => (
                    <span
                      key={d}
                      className={`text-[10px] px-1.5 py-0.5 rounded font-mono font-medium ${
                        product.available_days.includes(d)
                          ? 'bg-gold/20 text-gold border border-gold/30'
                          : 'bg-ink/40 text-cream/15 border border-cream/10'
                      }`}
                    >
                      {t(`product.day_${d}`)}
                    </span>
                  ))}
                </div>
              )}
              {scheduleLines.length > 0 && (
                <ul className="mt-2 space-y-2">
                  {scheduleLines.map((l) => (
                    <li key={l.kind} className="text-sm text-cream/80">
                      {scheduleLines.length > 1 && (
                        <span className="block text-[11px] uppercase tracking-wider text-cream/45">
                          {t(l.kind === 'dinner' ? 'product.schedule_dinner' : 'product.schedule_show_only')}
                        </span>
                      )}
                      {l.text}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )}

        {(neighborhood || address) && (
          <div className={tile}>
            <span className={iconBox}><MapPin className="h-[18px] w-[18px]" strokeWidth={1.8} aria-hidden /></span>
            <div className="min-w-0">
              <p className="text-[11px] uppercase tracking-wider text-gold-soft mb-1.5">{t('product.location')}</p>
              {neighborhood && <p className="text-sm font-medium text-cream/85">{neighborhood}</p>}
              {address && <p className="mt-0.5 text-sm text-cream/60">{address}</p>}
              {address && (
                <a href="#house-map" className="mt-1.5 inline-block text-xs text-gold-soft hover:text-gold underline-offset-2 hover:underline">
                  {t('product.see_map')} ↓
                </a>
              )}
            </div>
          </div>
        )}

        {anyTransfer && (
          <div className={tile}>
            <span className={iconBox}><Sparkles className="h-[18px] w-[18px]" strokeWidth={1.8} aria-hidden /></span>
            <div className="min-w-0">
              <p className="text-[11px] uppercase tracking-wider text-gold-soft mb-1.5">{t('product.services_included')}</p>
              <div className="flex flex-wrap gap-1.5">
                {/* La cena no se afirma a nivel casa: hay casas con servicios sin cena (Solo Show); lo que incluye
                    cada servicio está en su tarjeta (pedido del 14/12). */}
                {anyTransfer && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] border border-sky-700/40 bg-sky-900/20 text-sky-300">
                    🚐 {t('product.transfer_included')}
                  </span>
                )}
              </div>
            </div>
          </div>
        )}

        {anyTransferAvailable && (
          <div className={`${tile} sm:col-span-2`}>
            <span className={iconBox}><Bus className="h-[18px] w-[18px]" strokeWidth={1.8} aria-hidden /></span>
            <div className="min-w-0 flex-1">
              <p className="text-[11px] uppercase tracking-wider text-gold-soft mb-1.5">{t('product.transfer_hotels_title')}</p>
              <p className="text-sm text-cream/70">{t('product.transfer_hotels_intro')}</p>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

function BookingSummary({
  product, option, sellerInfo, preview, onBook, onGoToOption,
}: {
  product: ProductDetail;
  option: ProductOption | null;
  sellerInfo: SellerPublicInfo | null;
  // Espejo en vivo de la card de opción seleccionada — ver SelectionPreview.
  preview: SelectionPreview;
  onBook: (method: 'mercadopago' | 'cash' | 'pix') => void;
  // Lleva a la tarjeta del servicio elegido (por si el cliente se movió por la página).
  onGoToOption: () => void;
}) {
  const { t, i18n } = useTranslation();
  const lang = i18n.resolvedLanguage;
  const exchangeRate = useExchangeRate();
  // Disponibilidad de los próximos días — para mostrar la urgencia real (si la hay)
  // acá mismo, antes de que el cliente abra el checkout y tenga que elegir una
  // fecha para recién ahí enterarse de que quedan pocos lugares.
  const [urgentDay, setUrgentDay] = useState<AvailabilityDay | null>(null);

  useEffect(() => {
    if (!option) { setUrgentDay(null); return; }
    let cancelled = false;
    const today = hoyBuenosAires();
    api.availability.forOption(
      option.id,
      today,
      sumarDias(today, 14),
    )
      .then((days) => {
        if (cancelled) return;
        setUrgentDay(days.find((d) => d.status === 'low') ?? null);
      })
      .catch(() => { if (!cancelled) setUrgentDay(null); });
    return () => { cancelled = true; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [option?.id]);

  // Hook antes del return temprano. Combina la cuenta del vendedor con los interruptores globales.
  const { cardOn, pixOn, anyOnline, cardPrimary } = useOnlinePayments(sellerInfo?.card_enabled);

  if (!option) return null;

  const showCash = sellerInfo?.is_permanent === true;
  const showCard = anyOnline;
  const showChildPrice = option.price_child_usd != null;
  const showTransferRow = option.transfer_mode !== 'none';
  const urgentDayLabel = urgentDay
    ? new Date(`${urgentDay.date}T00:00:00`).toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit' })
    : null;

  // Mismo cálculo que la card de opciones — lo que se ve acá es exactamente lo que
  // se va a cobrar si se confirma con estos botones.
  useHotels();
  const zone = zoneForHotel(preview.transferHotel ?? '');
  const { totalUsd, transferUsd, infantTransferUsd } = computeBookingTotals(option, preview.adults, preview.children, preview.transferQty, showChildPrice, preview.infants, zone);
  const totalArs = exchangeRate != null ? Math.round(totalUsd * exchangeRate) : null;
  // Desglose línea por línea (13/12): el cliente ve qué suma cada cosa, no solo cantidades.
  const adultsUsd = round2(option.price_adult_usd * preview.adults);
  const childrenUsd = showChildPrice ? round2((option.price_child_usd ?? 0) * preview.children) : 0;
  const transferUnit = transferUnitPrice(option, zone);
  const transferPax = preview.transferQty + (infantTransferUsd > 0 ? preview.infants : 0);
  const zoneRange = transferPriceRange(option);
  const thumb = product.logo_url ?? product.hero_image;
  const row = 'flex items-start justify-between gap-3 py-2';

  return (
    // Fondo opaco a propósito: translúcido dejaba ver las chispas del fondo detrás de "Tu elección".
    <div className="rounded-xl border border-gold/25 bg-ink-soft p-4 shadow-xl shadow-black/30">
      <p className="text-[11px] uppercase tracking-widest text-gold-soft">{t('product.your_selection')}</p>

      {/* Casa (con su logo) y servicio elegido. */}
      <div className="mt-2.5 flex items-center gap-3">
        {thumb && (
          <span className={`shrink-0 h-14 w-14 rounded-xl overflow-hidden border border-gold/30 ring-1 ring-inset ring-gold/10 ${product.logo_url ? 'bg-ink p-1.5' : 'bg-ink'}`}>
            <FadeImg src={thumb} alt="" className={`h-full w-full ${product.logo_url ? 'object-contain' : 'object-cover'}`} />
          </span>
        )}
        <div className="min-w-0">
          <h3 className="font-display text-2xl text-cream leading-tight">{product.name}</h3>
          <button
            type="button"
            onClick={onGoToOption}
            className="text-left text-sm text-gold-soft leading-snug hover:text-gold underline decoration-gold/30 underline-offset-2 hover:decoration-gold"
            title={t('product.go_to_option')}
          >
            {localized(option, 'name', lang)} <span aria-hidden>↓</span>
          </button>
        </div>
      </div>

      {urgentDayLabel && (
        <p className="mt-3 inline-flex items-center gap-1.5 rounded-full border border-gold/30 bg-gold/10 px-3 py-1 text-xs text-gold-soft">
          ⚡ Pocos lugares el {urgentDayLabel}
          {urgentDay?.remaining != null ? ` (quedan ${urgentDay.remaining})` : ''}
        </p>
      )}

      {/* Fecha arriba del desglose: es lo primero que el cliente quiere confirmar. */}
      <div className={`mt-3 rounded-lg border px-3 py-2 flex items-center justify-between gap-3 text-sm ${
        preview.capacityBlocked ? 'border-bordeaux-light/40 bg-bordeaux-deep/10'
          : preview.date ? 'border-emerald-500/30 bg-emerald-500/5' : 'border-gold/15 bg-ink/30'
      }`}>
        <span className="text-cream/60">📅 {t('checkout.service_date')}</span>
        <span className={preview.capacityBlocked ? 'text-bordeaux-light font-medium' : preview.date ? 'text-emerald-400 font-medium' : 'text-cream/40'}>
          {preview.date ? formatShortDate(preview.date) : t('product.no_date')}
        </span>
      </div>

      {/* Desglose sincronizado con la tarjeta del servicio: cambia apenas se toca algo allá. */}
      <div className="mt-2 divide-y divide-gold/10 text-sm">
        <div className={row}>
          <span className="text-cream/70">
            {t('checkout.adults')}
            <span className="block text-[11px] text-cream/40">{preview.adults} × {usd(option.price_adult_usd)}</span>
          </span>
          <span className="text-cream/90 font-medium whitespace-nowrap">{usd(adultsUsd)}</span>
        </div>
        {showChildPrice && (
          <div className={row}>
            <span className="text-cream/70">
              {t('product.children')}{product.children_age_label ? ` (${product.children_age_label})` : ''}
              <span className="block text-[11px] text-cream/40">{preview.children} × {usd(option.price_child_usd)}</span>
            </span>
            <span className="text-cream/90 font-medium whitespace-nowrap">{usd(childrenUsd)}</span>
          </div>
        )}
        {preview.infants > 0 && (
          <div className={row}>
            <span className="text-cream/70">
              {t('checkout.infants')}{product.infant_age_label ? ` (${product.infant_age_label})` : ''}
              <span className="block text-[11px] text-cream/40">{preview.infants} × {t('product.infant_free')}</span>
            </span>
            <span className="text-emerald-400 font-medium whitespace-nowrap">USD 0</span>
          </div>
        )}
        {showTransferRow && (
          <div className={row}>
            <span className="text-cream/70 min-w-0">
              🚐 {t('checkout.transfer')}
              {preview.transferQty > 0 && option.transfer_mode === 'optional' && (
                <span className="block text-[11px] text-cream/40">
                  {transferPax} × USD {zoneRange.hasZonePricing && !preview.transferHotel ? `${t('product.transfer_from')} ${formatAmount(zoneRange.min)}` : formatAmount(transferUnit)}
                </span>
              )}
              {preview.transferHotel && <span className="block text-[11px] text-cream/50 truncate">{preview.transferHotel}</span>}
            </span>
            <span className="font-medium whitespace-nowrap">
              {preview.transferQty === 0
                ? <span className="text-cream/40">{t('transfer_ui.no')}</span>
                : option.transfer_mode === 'included'
                  ? <span className="text-emerald-400">{t('product.transfer_included_free')}</span>
                  : <span className="text-cream/90">{usd(round2(transferUsd + infantTransferUsd))}</span>}
            </span>
          </div>
        )}
      </div>

      {preview.capacityBlocked && (
        <p className="mt-2 text-xs text-bordeaux-light">⚠ {t('product.no_capacity_for_pax')}</p>
      )}

      <div className="mt-1 pt-3 border-t border-gold/25 flex items-end justify-between gap-3">
        <span className="text-sm text-cream/60">
          {t('checkout.total')}
          {transferUsd > 0 && zoneRange.hasZonePricing && !preview.transferHotel && <span className="block text-[10px] text-cream/40">({t('product.transfer_from')})</span>}
        </span>
        <div className="text-right">
          <p className="text-3xl font-display text-gold leading-tight">{usd(totalUsd)}</p>
          {totalArs != null && <p className="text-xs text-cream/40">{ars(totalArs)}</p>}
        </div>
      </div>

      <div className="mt-3 rounded-lg bg-gold/5 border border-gold/15 px-2.5 py-2 flex gap-2 items-start">
        <span className="text-gold-soft text-sm shrink-0 leading-none mt-0.5">💱</span>
        <p className="text-[11px] text-cream/60 leading-snug">{t(payKey('product.currency_notice', { cardOn, pixOn }))}</p>
      </div>

      <div className="mt-3 space-y-1.5">
        {cardOn && (
          <button
            type="button"
            disabled={preview.capacityBlocked}
            onClick={() => onBook('mercadopago')}
            className="btn-primary w-full gap-2 py-2.5 disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {CreditCardIcon}
            {showCash ? t('checkout.pay_with_mp') : t('product.book_cta')}
          </button>
        )}
        {pixOn && (
          <button
            type="button"
            disabled={preview.capacityBlocked}
            onClick={() => onBook('pix')}
            className="w-full inline-flex items-center justify-center gap-2 rounded-md border border-[#32BCAD]/40 bg-[#32BCAD]/10 px-6 py-2.5 text-sm font-medium text-[#5fd9cb] hover:bg-[#32BCAD]/20 transition disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {PixIcon}
            {t('checkout.pay_with_pix')}
          </button>
        )}
        {showCash && (
          <button
            type="button"
            disabled={preview.capacityBlocked}
            onClick={() => onBook('cash')}
            className={`disabled:opacity-40 disabled:cursor-not-allowed ${showCard ? 'btn-ghost w-full py-2.5' : 'btn-primary w-full py-2.5'}`}
          >
            {t('checkout.pay_with_seller')}
          </button>
        )}
        <p className="mt-1 text-xs text-cream/40 text-center">{t(cardOn
          ? cardTextKey(payKey('product.secure_payment', { cardOn, pixOn }), cardPrimary)
          : payKey('product.secure_payment', { cardOn, pixOn }))}</p>
      </div>
    </div>
  );
}
