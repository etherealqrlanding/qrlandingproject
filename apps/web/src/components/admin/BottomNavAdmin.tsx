import { useEffect, useState } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { BOTTOM_NAV_PINNED_PATHS, type AdminNavItem } from '../../lib/adminNav';
import { Ellipsis } from 'lucide-react';
import MoreSheet from '../MoreSheet';
import { NavIconBox, tabClass, tabLabelClass, tileClass, tileLabelClass } from '../nav/navStyles';

interface Props {
  items: AdminNavItem[];
  newOrdersCount?: number;
}

export default function BottomNavAdmin({ items, newOrdersCount = 0 }: Readonly<Props>) {
  const [moreOpen, setMoreOpen] = useState(false);
  const location = useLocation();

  // Si se navega mientras el sheet de "Más" está abierto (ej. desde uno de sus
  // propios links), lo cerramos — evita que quede colgado sobre la pantalla nueva.
  useEffect(() => { setMoreOpen(false); }, [location.pathname]);

  // Regla: el panel "Más" siempre muestra 6 opciones (3 arriba y 3 abajo). Con la sección Admins (solo super_admin) sobra
  // una, así que en ese caso Settings pasa a la barra fija.
  const hasAdmins = items.some((item) => item.to === '/admin/admins');
  const isPinned = (to: string) => BOTTOM_NAV_PINNED_PATHS.has(to) || (hasAdmins && to === '/admin/settings');
  const pinned = items.filter((item) => isPinned(item.to));
  const rest = items.filter((item) => !isPinned(item.to));

  return (
    <nav
      className="md:hidden fixed bottom-0 inset-x-0 z-40 bg-ink/[0.97] backdrop-blur-xl border-t border-gold/20"
      style={{ paddingBottom: 'calc(env(safe-area-inset-bottom, 0px) * 0.6)' }}
    >
      <div className="flex h-[60px] items-stretch px-3">
        {pinned.map((item) => (
          <NavLink key={item.to} to={item.to} end={item.end} className={({ isActive }) => tabClass(isActive)}>
            {({ isActive }) => (
              <>
                <NavIconBox icon={item.Icon} active={isActive} badge={item.to === '/admin/orders' ? newOrdersCount : undefined} />
                <span className={tabLabelClass}>{item.label}</span>
              </>
            )}
          </NavLink>
        ))}

        {rest.length > 0 && (() => {
          const moreActive = rest.some((item) => (item.end ? location.pathname === item.to : location.pathname.startsWith(item.to)));
          return (
            <button type="button" onClick={() => setMoreOpen(true)} aria-label="Más opciones" className={tabClass(moreActive)}>
              <NavIconBox icon={Ellipsis} active={moreActive} />
              <span className={tabLabelClass}>Más</span>
            </button>
          );
        })()}
      </div>

      {/* Sheet "Más" — el resto de las secciones del admin, en grilla, para no
          tener que seguir agregando iconos a la barra fija cada vez que crece el menú. */}
      {moreOpen && (
        <MoreSheet title="Más" onClose={() => setMoreOpen(false)}>
          <div className="px-4 pb-3 grid grid-cols-3 gap-2.5">
            {rest.map((item, i) => (
              <NavLink key={item.to} to={item.to} end={item.end} className={({ isActive }) => tileClass(isActive, i)}>
                {({ isActive }) => (
                  <>
                    <NavIconBox icon={item.Icon} active={isActive} size="tile" tone={i} />
                    <span className={tileLabelClass}>{item.label}</span>
                  </>
                )}
              </NavLink>
            ))}
          </div>
        </MoreSheet>
      )}
    </nav>
  );
}
