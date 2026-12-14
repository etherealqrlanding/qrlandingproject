import { Link, NavLink, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Menu, MenuButton, MenuItem, MenuItems } from '@headlessui/react';
import { ChevronDown, CircleHelp, FileText, Phone, Sparkles, type LucideIcon } from 'lucide-react';
import Logo from './Logo';
import LanguageSwitcher from './LanguageSwitcher';
import { dropdownPanel } from './nav/navStyles';

// Rutas agrupadas dentro del submenú "Más" del navbar de escritorio — para
// resaltar el trigger cuando el cliente está parado en alguna de ellas.
const MORE_PATHS = ['/preguntas-frecuentes', '/nosotros', '/terminos-y-condiciones', '/contacto'];

const MORE_ITEMS: { to: string; key: string; Icon: LucideIcon }[] = [
  { to: '/preguntas-frecuentes', key: 'nav.faq', Icon: CircleHelp },
  { to: '/nosotros', key: 'nav.about', Icon: Sparkles },
  { to: '/terminos-y-condiciones', key: 'nav.terms', Icon: FileText },
  { to: '/contacto', key: 'nav.contact', Icon: Phone },
];

// Enlaces del navbar de escritorio: píldora que se ilumina al pasar el mouse y queda marcada en la página actual.
const pill = (active: boolean) =>
  `inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 transition-colors duration-150 focus:outline-none ${
    active ? 'bg-gold/10 text-gold' : 'text-cream/85 hover:bg-gold/[0.07] hover:text-gold'
  }`;

export default function Navbar() {
  const { t } = useTranslation();
  const location = useLocation();
  const moreActive = MORE_PATHS.some((p) => location.pathname.startsWith(p));

  return (
    <header
      className="sticky top-0 z-30 border-b border-gold/15 bg-[#05070d]/70 backdrop-blur-xl"
      style={{ paddingTop: 'env(safe-area-inset-top, 0px)' }}
    >
      <div className="container-narrow flex items-center justify-between h-[60px] md:h-16">
        <Link to="/" aria-label="Tango QR" className="flex items-center transition-opacity active:opacity-70">
          <Logo className="h-12 md:h-14 w-auto" />
        </Link>
        <nav className="hidden md:flex items-center gap-1 text-sm font-medium">
          <NavLink to="/shows" className={({ isActive }) => pill(isActive)}>{t('nav.shows')}</NavLink>

          <Menu as="div" className="relative">
            <MenuButton className={({ open }) => pill(moreActive || open)}>
              {({ open }) => (
                <>
                  {t('nav.more')}
                  <ChevronDown aria-hidden className={`h-3.5 w-3.5 shrink-0 transition-transform duration-200 ${open ? 'rotate-180' : ''}`} strokeWidth={2} />
                </>
              )}
            </MenuButton>
            <MenuItems
              transition
              className={`absolute z-50 top-full left-1/2 -translate-x-1/2 mt-3 w-64 ${dropdownPanel}`}
            >
              {MORE_ITEMS.map(({ to, key, Icon }) => (
                <MenuItem key={to}>
                  {({ focus }) => (
                    <NavLink
                      to={to}
                      className={({ isActive }) =>
                        `group flex items-center gap-3 rounded-xl px-2.5 py-2 text-sm transition-colors ${
                          isActive ? 'text-gold' : 'text-cream/90'
                        } ${focus ? 'bg-gold/10' : ''}`
                      }
                    >
                      {({ isActive }) => (
                        <>
                          <span
                            className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border transition-colors ${
                              isActive || focus ? 'border-gold/60 bg-gold/15 text-gold' : 'border-cream/15 bg-cream/[0.03] text-cream/60'
                            }`}
                          >
                            <Icon className="h-4 w-4" strokeWidth={1.8} aria-hidden />
                          </span>
                          {t(key)}
                        </>
                      )}
                    </NavLink>
                  )}
                </MenuItem>
              ))}
            </MenuItems>
          </Menu>
        </nav>
        <div className="flex items-center gap-3 md:gap-4">
          <LanguageSwitcher />
          <Link to="/shows" className="hidden md:inline-flex btn-primary text-sm py-2 px-4">{t('nav.book')}</Link>
        </div>
      </div>
      <div aria-hidden className="pointer-events-none absolute inset-x-0 -bottom-px h-px bg-gradient-to-r from-transparent via-gold/40 to-transparent" />
    </header>
  );
}
