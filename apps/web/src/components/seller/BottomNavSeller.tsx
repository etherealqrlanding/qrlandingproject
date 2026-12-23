import { useEffect, useState } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import MoreSheet from '../MoreSheet';
import { useSellerAuth } from '../../hooks/useSellerAuth';
import { Archive, Bell, CircleHelp, CirclePlus, ClipboardList, Ellipsis, LayoutDashboard, PlayCircle, Settings, Ticket, Users, Wallet, type LucideIcon } from 'lucide-react';
import { NavIconBox, tabClass, tabLabelClass, tileClass, tileLabelClass } from '../nav/navStyles';

interface Props {
  unread: number;
}

const PINNED: { to: string; label: string; icon: LucideIcon; end?: boolean; notif?: boolean }[] = [
  { to: '/seller', label: 'Resumen', icon: LayoutDashboard, end: true },
  { to: '/seller/catalogo', label: 'Catálogo', icon: Ticket },
  { to: '/seller/nueva-reserva', label: 'Nueva', icon: CirclePlus },
  { to: '/seller/ventas', label: 'Órdenes', icon: ClipboardList },
];

// Regla: el panel "Más" muestra 6 opciones (3 arriba y 3 abajo). Con "Guía" son 6 sin "Mi equipo" y 7 con él (una fila más, el panel se desliza); las Alertas viven acá
// (la barra fija quedó con 4 pestañas + "Más") y el contador de sin leer se ve sobre el botón "Más" y sobre su baldosa.
const MORE_BASE: { to: string; label: string; icon: LucideIcon; notif?: boolean }[] = [
  { to: '/seller/notificaciones', label: 'Alertas', icon: Bell, notif: true },
  { to: '/seller/configuracion', label: 'Configuración', icon: Settings },
  { to: '/seller/liquidaciones', label: 'Liquidaciones', icon: Wallet },
  { to: '/seller/archivo', label: 'Archivo', icon: Archive },
  { to: '/seller/guia', label: 'Guía', icon: PlayCircle },
  { to: '/seller/ayuda', label: 'Ayuda', icon: CircleHelp },
];

// Solo si el admin habilitó "Mi equipo" para esta cuenta — ver SellerLayout.
const NAV_TEAM = { to: '/seller/equipo', label: 'Mi Equipo', icon: Users };

export default function BottomNavSeller({ unread }: Readonly<Props>) {
  const [moreOpen, setMoreOpen] = useState(false);
  const location = useLocation();
  const { me } = useSellerAuth();

  // Si se navega mientras el sheet de "Más" está abierto (ej. desde uno de sus
  // propios links), lo cerramos — evita que quede colgado sobre la pantalla nueva.
  useEffect(() => { setMoreOpen(false); }, [location.pathname]);

  const MORE: typeof MORE_BASE = me?.team_enabled ? [NAV_TEAM, ...MORE_BASE] : MORE_BASE;
  const moreActive = MORE.some((item) => location.pathname.startsWith(item.to));

  return (
    <nav
      className="md:hidden fixed bottom-0 inset-x-0 z-40 bg-ink/[0.97] backdrop-blur-xl border-t border-gold/20"
      style={{ paddingBottom: 'calc(env(safe-area-inset-bottom, 0px) * 0.6)' }}
    >
      <div className="flex h-[60px] items-stretch px-3">
        {PINNED.map((item) => (
          <NavLink key={item.to} to={item.to} end={item.end} className={({ isActive }) => tabClass(isActive)}>
            {({ isActive }) => (
              <>
                <NavIconBox icon={item.icon} active={isActive} badge={item.notif ? unread : undefined} />
                <span className={tabLabelClass}>{item.label}</span>
              </>
            )}
          </NavLink>
        ))}

        <button type="button" onClick={() => setMoreOpen(true)} aria-label="Más opciones" className={tabClass(moreActive)}>
          <NavIconBox icon={Ellipsis} active={moreActive} badge={unread} />
          <span className={tabLabelClass}>Más</span>
        </button>
      </div>

      {moreOpen && (
        <MoreSheet title="Más" onClose={() => setMoreOpen(false)}>
          <div className="px-4 pb-3 grid grid-cols-3 gap-2.5">
            {MORE.map((item, i) => (
              <NavLink key={item.to} to={item.to} className={({ isActive }) => tileClass(isActive, i)}>
                {({ isActive }) => (
                  <>
                    <NavIconBox icon={item.icon} active={isActive} size="tile" tone={i} badge={item.notif ? unread : undefined} />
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
