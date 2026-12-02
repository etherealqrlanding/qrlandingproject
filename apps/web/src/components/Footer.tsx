import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import Logo from './Logo';

const LINKS = [
  { to: '/preguntas-frecuentes', key: 'nav.faq_short' },
  { to: '/nosotros', key: 'nav.about' },
  { to: '/terminos-y-condiciones', key: 'nav.terms_short' },
  { to: '/contacto', key: 'nav.contact' },
] as const;

export default function Footer() {
  const { t } = useTranslation();
  const year = new Date().getFullYear();
  return (
    <footer className="relative mt-10 md:mt-24 border-t border-gold/15">
      <div aria-hidden className="pointer-events-none absolute inset-x-0 -top-px h-px bg-gradient-to-r from-transparent via-gold/40 to-transparent" />
      <div className="container-narrow pt-8 md:pt-10 pb-6 flex flex-col md:flex-row items-center justify-between gap-5 md:gap-6 text-sm text-cream/60">
        <div className="flex flex-col items-center md:items-start gap-2.5">
          <Logo className="h-12 md:h-14 w-auto" />
          <p className="font-display tracking-wide text-cream/70">{t('footer.tagline')}</p>
        </div>
        <nav aria-label="Footer" className="flex flex-wrap items-center justify-center gap-2">
          {LINKS.map((l) => (
            <Link
              key={l.to}
              to={l.to}
              className="rounded-full border border-cream/15 bg-cream/[0.03] px-3.5 py-1.5 text-xs text-cream/70 transition hover:border-gold/50 hover:text-gold active:scale-95"
            >
              {t(l.key)}
            </Link>
          ))}
        </nav>
      </div>
      <p className="container-narrow pb-6 text-center md:text-left text-xs text-cream/40">© {year} · {t('footer.rights')}</p>
    </footer>
  );
}
