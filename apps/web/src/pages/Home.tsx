import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Landmark, Sparkles } from 'lucide-react';
import RefBadge from '../components/RefBadge';
import { FileteCorners } from '../components/Filete';
import Logo from '../components/Logo';
import ProductCard from '../components/ProductCard';
import HeroSlideshow from '../components/HeroSlideshow';
import QuickSelect from '../components/QuickSelect';
import PaymentMethods from '../components/PaymentMethods';
import PlatformShowcase from '../components/PlatformShowcase';
import GoldSparks from '../components/GoldSparks';
import { useOnlinePayments } from '../lib/usePaymentMethods';
import ShareButton from '../components/ShareButton';
import Reveal from '../components/Reveal';
import { api, type SellerPublicInfo } from '../lib/api';
import { localized, localizedArray } from '../lib/i18nFields';
import { useExchangeRate, fmtArs } from '../lib/useExchangeRate';
import { getStoredRef } from '../lib/referral';
import { buildShareUrl } from '../lib/shareLinks';
import type { ProductDetail, ProductSummary } from '../types/api';
import { formatAmount } from '../lib/formato';

function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

const HouseIcon = <Landmark className="h-[18px] w-[18px]" strokeWidth={1.7} aria-hidden />;

const ServiceIcon = <Sparkles className="h-[18px] w-[18px]" strokeWidth={1.7} aria-hidden />;

const DinnerIcon = (
  <svg viewBox="0 0 20 20" fill="none" className="h-3 w-3" aria-hidden>
    <path d="M5 2.5v5.5a1.5 1.5 0 003 0V2.5M6.5 2.5V18" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
    <path d="M14.5 2.5c-1.4 0-2.5 1.6-2.5 4s1.1 3.2 2 3.6V18" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

const TransferIcon = (
  <svg viewBox="0 0 20 20" fill="none" className="h-3 w-3" aria-hidden>
    <path d="M2 12.5V7a1 1 0 011-1h9l3 3.5h2a1 1 0 011 1v2.5" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
    <path d="M2 12.5h16" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
    <circle cx="6" cy="14.5" r="1.6" stroke="currentColor" strokeWidth="1.3" />
    <circle cx="15" cy="14.5" r="1.6" stroke="currentColor" strokeWidth="1.3" />
  </svg>
);

interface HeroStep {
  title: string;
  desc: string;
}

const HOUSES_CATEGORY = 'shows-de-tango';

// "Cómo reservás": cada paso se enciende STEP_S segundos después del anterior. La estela sale de su
// línea LINE_LAG_S después y tarda el 20 % del ciclo (index.css), así llega justo cuando se enciende el
// número siguiente: con 4 pasos, ciclo de 6 s, estela de 1,2 s que sale a los 0,3 s.
const STEP_S = 1.5;
const LINE_LAG_S = 0.3;

export default function Home() {
  const { t, i18n } = useTranslation();
  const lang = i18n.resolvedLanguage;
  const navigate = useNavigate();
  const exchangeRate = useExchangeRate();
  const [featured, setFeatured] = useState<ProductSummary[]>([]);
  const [heroImages, setHeroImages] = useState<string[]>([]);
  const [houses, setHouses] = useState<ProductSummary[]>([]);
  const [selectedHouseSlug, setSelectedHouseSlug] = useState('');
  const [selectedHouseDetail, setSelectedHouseDetail] = useState<ProductDetail | null>(null);
  const [sellerInfo, setSellerInfo] = useState<SellerPublicInfo | null>(null);
  const steps = t('hero.steps', { returnObjects: true }) as HeroStep[];
  // Mismo criterio que ProductPage: tarjeta es el medio por defecto (arranca mostrado
  // mientras carga sellerInfo), efectivo es la excepción (arranca oculto).
  const { cardOn, pixOn } = useOnlinePayments(sellerInfo?.card_enabled);
  const showCashMethod = sellerInfo?.is_permanent === true;

  useEffect(() => {
    const code = getStoredRef();
    if (!code) return;
    api.checkout.sellerInfo(code).then(setSellerInfo).catch(() => {});
  }, []);

  useEffect(() => {
    let cancelled = false;
    api.products.list({ category: HOUSES_CATEGORY })
      .then((rows) => {
        if (cancelled) return;
        setHouses(rows);
        setFeatured(rows.slice(0, 9));
        // El slide del hero arranca con Tango Porteño primero (pedido puntual) — el
        // resto del orden (listado de casas, destacadas) no se toca.
        const heroOrder = [...rows].sort((a, b) => {
          if (a.slug === 'tango-porteno') return -1;
          if (b.slug === 'tango-porteno') return 1;
          return 0;
        });
        setHeroImages(
          heroOrder.map((r) => r.hero_image).filter((u): u is string => !!u).slice(0, 5),
        );
      })
      .catch(() => { /* silencioso en home; lo verán en /shows */ });
    return () => { cancelled = true; };
  }, []);

  // Selector rápido del hero: primero se elige la casa, y recién ahí se cargan
  // sus servicios (los "tiers" / product_options de esa casa) para elegir directo.
  function handleHouseSelect(slug: string) {
    setSelectedHouseSlug(slug);
    setSelectedHouseDetail(null);
    if (!slug) return;
    api.products.bySlug(slug)
      .then(setSelectedHouseDetail)
      .catch(() => setSelectedHouseDetail(null));
  }

  function handleServiceSelect(optionId: string) {
    if (optionId && selectedHouseSlug) {
      navigate(`/shows/${selectedHouseSlug}?option=${optionId}`);
    }
  }

  return (
    <>
      <section className="relative overflow-hidden">
        {/* Fotos + oscurecido, con una máscara que las desvanece hacia abajo: al pie se ve el fondo
            nocturno de toda la web (NightSky), sin una línea de corte. */}
        <div aria-hidden className="absolute inset-0 [mask-image:linear-gradient(to_bottom,black_55%,transparent_100%)]">
          <HeroSlideshow images={heroImages} />
          {/* Oscurecido para legibilidad del texto sobre las fotos, en el azul noche del fondo */}
          <div className="absolute inset-0 bg-gradient-to-b from-[#05070d]/80 via-[#05070d]/85 to-[#05070d]/90" />
        </div>
        {/* Chispas por encima de las fotos (las del fondo quedan tapadas por ellas). Una sola tanda, a
            propósito: con más se veía recargado (pedido del 13/12). */}
        <GoldSparks />
        <div className="relative container-narrow pb-8 sm:pb-16 md:pb-24 flex flex-col items-center text-center">
          {/* PRIMERA PANTALLA: todo hasta la nota de moneda entra en el alto visible, en celular y escritorio.
              Tamaños y separaciones salen del alto de la pantalla (vh) para que quede proporcionado. */}
          <div className="hero-fold w-full flex flex-col items-center justify-center gap-[clamp(0.6rem,2vh,1.6rem)] md:gap-[clamp(1rem,3.4vh,2.75rem)] py-[clamp(0.5rem,1.5vh,1.5rem)]">
          <RefBadge />
          {/* El logo grande de la portada va solo en escritorio; en el celular ya está en el header. */}
          <Logo tagline={false} className="hidden md:block h-[clamp(2.75rem,7.5vh,5rem)] w-auto" />
          <p className="text-[10px] sm:text-xs md:text-sm font-medium uppercase tracking-[0.12em] sm:tracking-[0.3em] text-gold-soft px-2 sm:px-4">
            {t('hero.eyebrow')}
          </p>
          <h1 className="font-display text-[clamp(1.45rem,4vh,2.2rem)] md:text-[clamp(2.3rem,7.5vh,4.2rem)] leading-[1.08] text-cream max-w-3xl">
            {t('hero.title')}
          </h1>

          <div className="relative w-full max-w-3xl md:max-w-4xl rounded-2xl border border-gold/40 bg-ink-soft p-3.5 sm:p-5 md:p-[clamp(1.5rem,4vh,2.75rem)] shadow-2xl shadow-gold/10 ring-1 ring-inset ring-gold/10">
            <FileteCorners />
            <p className="font-display text-xl md:text-[clamp(1.5rem,3.6vh,2.1rem)] text-gold leading-tight">
              {t('hero.quick_select.label')}
            </p>
            <p className="mt-1 hidden sm:block text-sm md:text-base text-cream/60">
              {t('hero.quick_select.subtitle')}
            </p>

            <div className="mt-2.5 sm:mt-4 grid sm:grid-cols-2 gap-2 sm:gap-4 text-left">
              <QuickSelect
                label={t('hero.quick_select.group_houses')}
                icon={HouseIcon}
                placeholder={t('hero.quick_select.placeholder_house')}
                value={selectedHouseSlug}
                onChange={handleHouseSelect}
                // Regla: el cartel está siempre que no haya una casa elegida (no solo la primera visita).
                hint={!selectedHouseSlug ? t('hero.quick_select.hint_house') : null}
                hintShort={t('hero.quick_select.hint_house_short')}
                options={houses.map((p) => {
                  const services = localizedArray(p, 'option_names', lang);
                  const shortDesc = localized(p, 'short_description', lang);
                  // Mostramos siempre la lista completa de servicios de la casa (no un conteo),
                  // compacta y con quiebre de línea en vez de cortarse con "...".
                  const meta = services.length > 0
                    ? services.join(' · ')
                    : (shortDesc ? truncate(shortDesc, 90) : undefined);
                  return {
                    value: p.slug,
                    label: p.name,
                    price: p.starting_price_usd != null
                      ? t('hero.quick_select.from_price', { price: formatAmount(p.starting_price_usd) })
                      : undefined,
                    meta,
                    thumbnail: p.hero_image,
                  };
                })}
              />

              <QuickSelect
                label={t('hero.quick_select.group_services')}
                icon={ServiceIcon}
                placeholder={
                  !selectedHouseSlug
                    ? t('hero.quick_select.placeholder_service_locked')
                    : !selectedHouseDetail
                    ? t('hero.quick_select.loading')
                    : t('hero.quick_select.placeholder_service')
                }
                value=""
                onChange={handleServiceSelect}
                // Elegida la casa, el cartel pasa al selector de servicio: es el paso que sigue.
                hint={selectedHouseSlug && selectedHouseDetail ? t('hero.quick_select.hint_service') : null}
                disabled={!selectedHouseDetail}
                loading={Boolean(selectedHouseSlug) && !selectedHouseDetail}
                options={(selectedHouseDetail?.options ?? []).map((opt) => {
                  const description = localized(opt, 'description', lang);
                  const tags: { icon: typeof DinnerIcon; label: string }[] = [];
                  if (opt.has_dinner) tags.push({ icon: DinnerIcon, label: t('hero.quick_select.tag_dinner') });
                  if (opt.transfer_mode === 'included') tags.push({ icon: TransferIcon, label: t('hero.quick_select.tag_transfer_included') });
                  else if (opt.transfer_mode === 'optional') tags.push({ icon: TransferIcon, label: t('hero.quick_select.tag_transfer') });
                  const usdPrice = t('hero.quick_select.price_badge', { price: formatAmount(opt.price_adult_usd) });
                  const price = exchangeRate != null
                    ? `${usdPrice} · ${fmtArs(opt.price_adult_usd * exchangeRate)}`
                    : usdPrice;
                  return {
                    value: String(opt.id),
                    label: localized(opt, 'name', lang) ?? '',
                    price,
                    tags,
                    meta: description ? truncate(description, 70) : undefined,
                    thumbnail: selectedHouseDetail?.hero_image,
                  };
                })}
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-2.5 sm:gap-3">
            <Link to="/shows" className="btn-primary rounded-full px-7 sm:px-8 md:px-10 py-3 sm:py-3.5 md:py-[clamp(0.9rem,2.2vh,1.25rem)] text-[15px] sm:text-base md:text-lg shadow-lg shadow-gold/20">
              {t('hero.cta_primary')}
            </Link>
            <ShareButton
              url={buildShareUrl('/', getStoredRef())}
              title={t('hero.title')}
              waMessage={t('share.site_message', { link: buildShareUrl('/', getStoredRef()) })}
              label={`↗ ${t('share.button')}`}
            />
          </div>

          <PaymentMethods variant="compact" showCash={showCashMethod} showCard={cardOn} showPix={pixOn} />
          </div>

          {/* Cómo funciona: guía para el cliente que recién llega por el QR del vendedor */}
          <Reveal className="relative mt-6 sm:mt-8 w-full text-left rounded-2xl border border-gold/15 bg-ink-soft p-4 sm:p-6 md:p-8">
            <FileteCorners className="h-8 w-8 sm:h-11 sm:w-11" />
            <p className="font-display text-xl sm:text-2xl text-cream">{t('hero.how_title')}</p>
            <p className="mt-1 text-sm text-cream/60 max-w-2xl">{t('hero.how_subtitle')}</p>

            {/* La luz recorre los pasos en relevo (index.css, "Cómo reservás"): el número i se enciende a
                los i × STEP_S segundos y la estela sale por su línea hasta el siguiente. */}
            <ol
              className="mt-4 sm:mt-7 grid gap-3.5 sm:gap-5 sm:grid-cols-2 lg:grid-cols-4"
              style={{ '--step-cycle': `${steps.length * STEP_S}s` } as React.CSSProperties}
            >
              {steps.map((step, i) => (
                <li key={step.title} className="relative flex gap-3 sm:block">
                  {/* Celular: los pasos van en columna, la línea baja del número al siguiente. */}
                  {i < steps.length - 1 && (
                    <span aria-hidden className="sm:hidden absolute left-4 top-10 -bottom-2.5 w-0.5 -translate-x-1/2 overflow-hidden rounded-full bg-gold/15">
                      <span
                        className="absolute inset-0 animate-step-line-y bg-gradient-to-b from-transparent via-gold-soft to-gold"
                        style={{ animationDelay: `${i * STEP_S + LINE_LAG_S}s` }}
                      />
                    </span>
                  )}
                  <div className="flex items-start sm:items-center gap-3">
                    <span
                      className="relative flex h-8 w-8 sm:h-9 sm:w-9 shrink-0 items-center justify-center rounded-xl border border-gold/40 bg-gold/10 font-display text-base sm:text-lg text-gold animate-step-node"
                      style={{ animationDelay: `${i * STEP_S}s` }}
                    >
                      {i + 1}
                    </span>
                    {i < steps.length - 1 && (
                      <span aria-hidden className="hidden lg:block relative h-0.5 flex-1 overflow-hidden rounded-full bg-gradient-to-r from-gold/30 to-gold/10">
                        <span
                          className="absolute inset-0 animate-step-line-x bg-gradient-to-r from-transparent via-gold-soft to-gold"
                          style={{ animationDelay: `${i * STEP_S + LINE_LAG_S}s` }}
                        />
                      </span>
                    )}
                  </div>
                  <div className="min-w-0">
                    <p className="sm:mt-3 font-medium text-cream leading-snug">{step.title}</p>
                    <p className="mt-0.5 sm:mt-1 text-[13px] sm:text-sm text-cream/60 leading-relaxed">{step.desc}</p>
                  </div>
                </li>
              ))}
            </ol>

            <div className="mt-5 sm:mt-7">
              <Link to="/shows" className="btn-primary rounded-full px-7">{t('hero.cta_primary')}</Link>
            </div>
          </Reveal>
        </div>
      </section>

      {/* "Casas destacadas" y "Tu reserva, sin vueltas" no pintan fondo ni borde propio: van sobre el
          fondo nocturno de toda la web (NightSky, App.tsx), así se ven como una sola superficie. */}
      <div className="relative">
      {/* El id "shows" (ancla) queda en la sección de afuera; el contenido sigue en container-narrow. */}
      <section id="shows" className="relative">
      <Reveal className="relative container-narrow py-12 md:py-20">
        <div className="flex items-end justify-between gap-4">
          <div>
            <p className="text-xs uppercase tracking-[0.3em] text-gold-soft">
              {t('categories.shows')}
            </p>
            <h2 className="mt-1.5 sm:mt-2 font-display text-3xl sm:text-4xl text-cream">
              {t('home.featured_title')}
            </h2>
          </div>
          <Link
            to="/shows"
            className="hidden sm:inline-flex items-center gap-1.5 rounded-full border border-gold/40 px-4 py-2 text-sm text-gold hover:bg-gold/10 transition"
          >
            {t('home.view_all')}{houses.length > 0 ? ` (${houses.length})` : ''} →
          </Link>
        </div>

        <div className="mt-6 sm:mt-10 grid grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-6">
          {featured.length === 0
            ? Array.from({ length: 9 }, (_, i) => (
                <div
                  key={i}
                  className={`aspect-[4/3] sm:aspect-[4/5] rounded-lg bg-ink-soft animate-pulse ${i === 8 ? 'hidden lg:block' : ''}`}
                />
              ))
            : featured.map((p, i) => (
                <Reveal key={p.id} pop delay={i * 60} className={i === 8 ? 'hidden lg:block' : undefined}>
                  <ProductCard product={p} priority={i < 4} />
                </Reveal>
              ))}
        </div>

        <div className="mt-8 sm:mt-12 flex justify-center">
          <Link to="/shows" className="btn-primary rounded-full text-base px-8">
            {t('home.view_all_cta')}{houses.length > 0 ? ` (${houses.length})` : ''} →
          </Link>
        </div>
      </Reveal>
      </section>

      <Reveal>
        <PlatformShowcase showCard={cardOn} showPix={pixOn} />
      </Reveal>
      </div>
    </>
  );
}
