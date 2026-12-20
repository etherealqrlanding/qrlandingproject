// Fuente única del menú del admin — la usan tanto el sidebar de desktop
// (AdminLayout) como la barra inferior de mobile (BottomNavAdmin), para que
// una sección nueva se agregue en un solo lugar y aparezca en los dos.
import { Archive, CalendarDays, ClipboardList, Hotel, Hourglass, LayoutDashboard, PencilLine, Settings, ShieldCheck, Store, UserRoundCheck, type LucideIcon } from 'lucide-react';

// `Icon` (lucide) lo usan el sidebar de desktop y la barra inferior de mobile.
export interface AdminNavItem { to: string; label: string; Icon: LucideIcon; end?: boolean }

export const ADMIN_NAV: AdminNavItem[] = [
  { to: '/admin', label: 'Dashboard', Icon: LayoutDashboard, end: true },
  { to: '/admin/products', label: 'Productos', Icon: Store },
  { to: '/admin/products/bulk-capacity', label: 'Cupos', Icon: CalendarDays },
  { to: '/admin/orders', label: 'Órdenes', Icon: ClipboardList },
  { to: '/admin/sellers', label: 'Recomendadores', Icon: UserRoundCheck },
  { to: '/admin/archivo', label: 'Archivo', Icon: Archive },
  { to: '/admin/holds', label: 'Cupos en espera', Icon: Hourglass },
  { to: '/admin/hotels', label: 'Hoteles', Icon: Hotel },
  { to: '/admin/content', label: 'Contenido', Icon: PencilLine },
  { to: '/admin/settings', label: 'Settings', Icon: Settings },
];

// Solo super_admin puede otorgar/quitar acceso admin — el resto ni ve el link.
export const ADMIN_SUPER_NAV: AdminNavItem = { to: '/admin/admins', label: 'Admins', Icon: ShieldCheck };

// Items fijos en la barra inferior de mobile (BottomNavAdmin) — solo las 3
// secciones de uso más frecuente/operativo. Todo lo demás (Dashboard, Cupos,
// Cupos en espera, Contenido, Settings, Admins) cae en el botón "Más", así la
// barra queda simple y no sigue creciendo cada vez que se agrega una sección
// nueva al sidebar.
export const BOTTOM_NAV_PINNED_PATHS = new Set<string>([
  '/admin/products', '/admin/sellers', '/admin/orders',
]);
