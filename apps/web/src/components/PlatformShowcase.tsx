import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { ArrowRight, Clock3, ShieldCheck, Star, Zap, type LucideIcon } from 'lucide-react';
import Logo from './Logo';
import { FileteCorners } from './Filete';

interface Benefit {
  title: string;
  desc: string;
}

const ICONS: LucideIcon[] = [ShieldCheck, Clock3, Zap, Star];

// Destello que pasa por las tarjetas en relevo: una cada SHEEN_STEP_S segundos (index.css, card-sheen).
const SHEEN_STEP_S = 2;


interface Props {
  // Tarjeta (Mercado Pago + Pix) habilitada para la cuenta detrás del ref actual
  // (sellers.card_enabled). Default true: es el medio por defecto mientras se
  // resuelve el sellerInfo o si no hay ref cargado todavía.
  showCard?: boolean;
  // Solo PIX prendido (tarjeta apagada): el primer beneficio no puede hablar de tarjeta.
  showPix?: boolean;
}

export default function PlatformShowcase({ showCard = true, showPix = false }: Props) {
  const { t } = useTranslation();
  const benefits = t('platform.benefits', { returnObjects: true }) as Benefit[];
  // El primer beneficio menciona "pagos con tarjeta" -- si esta cuenta no la tiene
  // habilitada, no podemos prometer un medio de pago que después no va a estar.
  const displayBenefits = showCard ? benefits : showPix ? [
    { title: benefits[0].title, desc: t('platform.benefit_pix_only_desc') },
    ...benefits.slice(1),
  ] : [
    { title: t('platform.benefit_cash_only_title'), desc: t('platform.benefit_cash_only_desc') },
    ...benefits.slice(1),
  ];

  return (
    // Sin fondo propio ni borde: va sobre el fondo nocturno de toda la web pública
    // (NightSky, en App.tsx), así no se nota el corte entre una sección y la otra.
    <section className="relative">

      <div className="relative container-narrow py-12 md:py-28 text-center">
        <Logo className="mx-auto h-8 md:h-10 w-auto opacity-90" />

        <p className="mt-5 md:mt-7 text-[11px] md:text-xs font-medium uppercase tracking-[0.2em] md:tracking-[0.3em] text-shimmer">
          {t('platform.eyebrow')}
        </p>
        <h2 className="mt-2 md:mt-3 font-display text-3xl md:text-5xl leading-[1.1] text-cream max-w-3xl mx-auto">
          {t('platform.title')}
        </h2>
        <p className="mt-3 md:mt-4 text-sm md:text-base text-cream/60 max-w-2xl mx-auto leading-relaxed">
          {t('platform.subtitle')}
        </p>

        <div
          className="mt-8 md:mt-14 grid gap-3 md:gap-5 sm:grid-cols-2 lg:grid-cols-4 text-left"
          style={{ '--sheen-cycle': `${displayBenefits.length * SHEEN_STEP_S}s` } as React.CSSProperties}
        >
          {displayBenefits.map((benefit, i) => {
            const Icon = ICONS[i % ICONS.length];
            const delay = { animationDelay: `${i * SHEEN_STEP_S}s` };
            return (
              <div
                key={benefit.title}
                className="relative overflow-hidden flex gap-3.5 sm:block rounded-2xl border border-gold/15 bg-ink-soft p-4 md:p-6 transition duration-300 hover:border-gold/35 md:hover:-translate-y-1 hover:shadow-xl hover:shadow-black/20"
              >
                <FileteCorners className="h-8 w-8 md:h-9 md:w-9" />
                {/* El borde se ilumina mientras pasa el destello (misma demora, mismo ciclo) */}
                <span
                  aria-hidden
                  className="pointer-events-none absolute inset-0 rounded-2xl border animate-card-ring"
                  style={delay}
                />
                <span
                  aria-hidden
                  className="pointer-events-none absolute inset-y-0 left-0 w-1/2 bg-gradient-to-r from-transparent via-gold/25 to-transparent animate-card-sheen"
                  style={delay}
                />
                <span
                  className="flex h-10 w-10 md:h-11 md:w-11 shrink-0 items-center justify-center rounded-2xl border border-gold/35 bg-gold/10 text-gold animate-icon-glow"
                  style={delay}
                >
                  <Icon className="h-5 w-5" strokeWidth={1.7} aria-hidden />
                </span>
                <div className="min-w-0">
                  <p className="sm:mt-4 font-medium text-cream leading-snug">{benefit.title}</p>
                  <p className="mt-1 md:mt-1.5 text-[13px] md:text-sm text-cream/60 leading-relaxed">{benefit.desc}</p>
                </div>
              </div>
            );
          })}
        </div>

        <div className="mt-8 md:mt-14">
          <Link to="/shows" className="btn-primary relative overflow-hidden rounded-full text-base px-8 gap-2">
            <span aria-hidden className="pointer-events-none absolute inset-y-0 left-0 w-1/3 bg-gradient-to-r from-transparent via-white/45 to-transparent animate-btn-shine" />
            {t('platform.cta')}
            <ArrowRight className="h-4 w-4" strokeWidth={2.2} aria-hidden />
          </Link>
        </div>
      </div>
    </section>
  );
}
