import { useEffect, useState } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { CircleHelp, Ellipsis, FileText, House, Phone, Sparkles, Ticket } from 'lucide-react';
import MoreSheet from './MoreSheet';
import { NavIconBox, tabClass, tabLabelClass, tileClass, tileLabelClass } from './nav/navStyles';

// Bandera del país de referencia de cada idioma (no una bandera "del idioma" en
// abstracto — ES→Argentina, porque es el mercado principal del sitio).
const LANG_FLAG: Record<string, string> = { es: '🇦🇷', en: '🇺🇸', pt: '🇧🇷' };
const LANG_ORDER = ['es', 'en', 'pt'];

// Rutas que agrupamos dentro de "Más" — para saber si hay que resaltar el
// botón cuando el cliente está parado en una de ellas.
const MORE_PATHS = ['/preguntas-frecuentes', '/nosotros', '/terminos-y-condiciones', '/contacto'];

export default function BottomNavPublic() {
  const { t, i18n } = useTranslation();
  const [moreOpen, setMoreOpen] = useState(false);
  const location = useLocation();

  // Si se navega mientras el sheet de "Más" está abierto (ej. desde uno de sus
  // propios links), lo cerramos — evita que quede colgado sobre la pantalla nueva.
  useEffect(() => { setMoreOpen(false); }, [location.pathname]);

  const lang = LANG_ORDER.includes(i18n.resolvedLanguage ?? 'es') ? (i18n.resolvedLanguage ?? 'es') : 'es';
  const moreActive = MORE_PATHS.some((p) => location.pathname.startsWith(p));

  return (
    <nav
      className="md:hidden fixed bottom-0 inset-x-0 z-40 bg-[#05070d] border-t border-gold/20"
      style={{ paddingBottom: 'calc(env(safe-area-inset-bottom, 0px) * 0.6)' }}
    >
      <div className="flex h-[60px] items-stretch px-3">
        <NavLink to="/" end className={({ isActive }) => tabClass(isActive)}>
          {({ isActive }) => (<><NavIconBox icon={House} active={isActive} /><span className={tabLabelClass}>{t('nav.home')}</span></>)}
        </NavLink>

        <NavLink to="/shows" className={({ isActive }) => tabClass(isActive)}>
          {({ isActive }) => (<><NavIconBox icon={Ticket} active={isActive} /><span className={tabLabelClass}>Shows</span></>)}
        </NavLink>

        <button type="button" onClick={() => setMoreOpen(true)} aria-label={t('nav.more_options')} className={tabClass(moreActive)}>
          <NavIconBox icon={Ellipsis} active={moreActive} />
          <span className={tabLabelClass}>{t('nav.more')}</span>
        </button>
      </div>

      {moreOpen && (
        <MoreSheet title={t('nav.more')} onClose={() => setMoreOpen(false)}>
          <div className="px-4 pb-3 grid grid-cols-2 gap-2.5">
            {[
              { to: '/preguntas-frecuentes', icon: CircleHelp, label: t('nav.faq_short') },
              { to: '/nosotros', icon: Sparkles, label: t('nav.about') },
              { to: '/terminos-y-condiciones', icon: FileText, label: t('nav.terms_short') },
              { to: '/contacto', icon: Phone, label: t('nav.contact') },
            ].map((it, i) => (
              <NavLink key={it.to} to={it.to} className={({ isActive }) => tileClass(isActive, i)}>
                {({ isActive }) => (<><NavIconBox icon={it.icon} active={isActive} size="tile" tone={i} /><span className={tileLabelClass}>{it.label}</span></>)}
              </NavLink>
            ))}
          </div>

          <div className="px-3 pb-3 pt-1">
            <p className="text-[10px] uppercase tracking-widest text-cream/35 px-2 mb-1.5">{t('nav.language')}</p>
            <div className="grid grid-cols-3 gap-1.5">
              {LANG_ORDER.map((code) => (
                <button
                  key={code}
                  type="button"
                  onClick={() => i18n.changeLanguage(code)}
                  className={`flex flex-col items-center justify-center gap-1 rounded-2xl py-2.5 border transition-colors ${
                    lang === code
                      ? 'text-gold bg-gold/15 border-gold/70'
                      : 'text-cream/60 border-cream/15 bg-cream/[0.03] active:bg-gold/5'
                  }`}
                >
                  <span className="text-lg leading-none">{LANG_FLAG[code]}</span>
                  <span className="text-[10px] leading-none uppercase tracking-widest">{code}</span>
                </button>
              ))}
            </div>
          </div>
        </MoreSheet>
      )}
    </nav>
  );
}
