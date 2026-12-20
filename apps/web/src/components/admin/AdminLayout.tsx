import { useCallback, useEffect, useRef, useState } from 'react';
import InstallAppBanner from '../InstallAppBanner';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useAdminAuth } from '../../hooks/useAdminAuth';
import { useNavIndicator } from '../../hooks/useNavIndicator';
import { adminApi, getAdminNotificationStreamUrl, type AdminNewOrderPaidEvent } from '../../lib/adminApi';
import { ADMIN_NAV, ADMIN_SUPER_NAV } from '../../lib/adminNav';
import BottomNavAdmin from './BottomNavAdmin';
import AssistantWidget from './AssistantWidget';
import { useScrollToHash } from '../../lib/useUrlTarget';
import Logo from '../Logo';
import { ChevronLeft, ExternalLink, LogOut } from 'lucide-react';
import { NavIconBox } from '../nav/navStyles';
import { useSideTip } from '../nav/SideTip';
import { notify } from '../../lib/dialogs';
import { ars } from '../../lib/formato';

const SSE_RECONNECT_MS = 5_000;

// Nombre del evento global que dispara el toast — OrdersList.tsx lo escucha para
// refrescar la lista en vivo si el admin ya está mirando esa pantalla.
export const NEW_ORDER_PAID_EVENT = 'admin:new-order-paid';

export default function AdminLayout() {
  const { me, signOut } = useAdminAuth();
  const navigate = useNavigate();
  const location = useLocation();
  useScrollToHash();
  const mainRef = useRef<HTMLElement>(null);
  const [toast, setToast] = useState<AdminNewOrderPaidEvent | null>(null);
  // Contador de órdenes nuevas sin ver — sube con cada push SSE, baja a 0 apenas el
  // admin entra a "Órdenes" (así lo sabe aunque no haya visto el toast, ej. si estaba
  // en otra pestaña del navegador cuando llegó el pago).
  const [newOrdersCount, setNewOrdersCount] = useState(0);
  const [previewLoading, setPreviewLoading] = useState(false);
  // Sidebar colapsable — preferencia persistida para que no se resetee al navegar/recargar.
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem('admin_sidebar_collapsed') === '1');
  const sideTip = useSideTip(collapsed);
  useEffect(() => {
    localStorage.setItem('admin_sidebar_collapsed', collapsed ? '1' : '0');
  }, [collapsed]);
  const navRef = useRef<HTMLElement>(null);
  const navIndicator = useNavIndicator(navRef, [location.pathname, collapsed]);
  const esRef = useRef<EventSource | null>(null);
  const reconnectRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toastRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Abre el sitio público en otra pestaña ya "adentro" del muro de exclusividad, sin
  // tener que pedirle el código a un vendedor real (ver GET /api/admin/preview-link).
  // El código se pide de antemano: en la app instalada (PWA) el navegador solo deja abrir una ventana si
  // se hace en el mismo instante del toque; si primero había que esperar a la API, la bloqueaba en silencio.
  const previewCode = useRef<string | null>(null);
  useEffect(() => {
    adminApi.previewLink().then((r) => { previewCode.current = r.ref_code; }).catch(() => { /* se reintenta al tocar */ });
  }, []);

  const openSite = (code: string) => {
    const url = new URL('/', window.location.origin);
    url.searchParams.set('ref', code);
    // Si el navegador bloquea la ventana nueva, se abre en esta misma para no quedarse sin respuesta.
    if (!window.open(url.toString(), '_blank')) window.location.href = url.toString();
  };

  const handlePreviewSite = async () => {
    if (previewCode.current) { openSite(previewCode.current); return; }
    setPreviewLoading(true);
    try {
      const { ref_code } = await adminApi.previewLink();
      previewCode.current = ref_code;
      openSite(ref_code);
    } catch {
      notify('No se pudo abrir la vista previa del sitio. Probá de nuevo en un momento.');
    } finally {
      setPreviewLoading(false);
    }
  };

  useEffect(() => {
    mainRef.current?.scrollTo({ top: 0, left: 0, behavior: 'instant' });
  }, [location.pathname]);

  // Al entrar a Órdenes, el admin ya "vio" las nuevas — se apaga el contador.
  useEffect(() => {
    if (location.pathname.startsWith('/admin/orders')) setNewOrdersCount(0);
  }, [location.pathname]);

  const handleSignOut = async () => {
    await signOut();
    navigate('/admin/login');
  };

  // Push en vivo: nueva orden pagada (MP o cobro en efectivo confirmado por el
  // vendedor). Muestra un toast desde cualquier pantalla del admin y, si ya está
  // mirando "Órdenes", esa pantalla escucha el mismo evento para refrescarse sola.
  const connectSSE = useCallback(async () => {
    if (esRef.current) { esRef.current.close(); esRef.current = null; }
    const url = await getAdminNotificationStreamUrl();
    if (!url) return;

    const es = new EventSource(url);
    esRef.current = es;

    es.addEventListener('new_order_paid', (e) => {
      try {
        const payload = JSON.parse(e.data) as AdminNewOrderPaidEvent;
        setToast(payload);
        if (toastRef.current) clearTimeout(toastRef.current);
        toastRef.current = setTimeout(() => setToast(null), 8000);
        // Si ya está parado en Órdenes, se considera "visto" al toque (esa pantalla se
        // refresca sola con el mismo evento) — si no, suma al contador del sidebar.
        if (!window.location.pathname.startsWith('/admin/orders')) {
          setNewOrdersCount((c) => c + 1);
        }
        window.dispatchEvent(new CustomEvent(NEW_ORDER_PAID_EVENT, { detail: payload }));
      } catch { /* ignore parse error */ }
    });

    es.onerror = () => {
      es.close();
      esRef.current = null;
      reconnectRef.current = setTimeout(() => { connectSSE(); }, SSE_RECONNECT_MS);
    };
  }, []);

  useEffect(() => {
    connectSSE();
    return () => {
      esRef.current?.close();
      if (reconnectRef.current) clearTimeout(reconnectRef.current);
      if (toastRef.current) clearTimeout(toastRef.current);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const fmtArs = (n: number) => `${ars(n)}`;
  const navItems = me?.admin.role === 'super_admin' ? [...ADMIN_NAV, ADMIN_SUPER_NAV] : ADMIN_NAV;

  return (
    <div className="h-[100dvh] overflow-hidden flex bg-ink text-cream">
      {/* Toast de nueva orden pagada — push en vivo, visible desde cualquier pantalla */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-[calc(5.5rem+env(safe-area-inset-bottom,0px))] right-4 md:bottom-6 md:right-6 z-50 max-w-sm rounded-xl border border-gold/30 bg-ink-soft shadow-xl px-4 py-3 flex items-start gap-3 animate-toast-in"
        >
          <span className="text-xl leading-none mt-0.5">🎉</span>
          <div className="flex-1 min-w-0">
            <p className="text-sm font-semibold text-cream">
              {toast.payment_method === 'cash' ? 'Cobro en efectivo confirmado' : '¡Nueva orden pagada!'}
            </p>
            <p className="text-xs text-cream/60 mt-0.5 line-clamp-2">
              {toast.customer_name} · {toast.option_name ?? 'Reserva'} · {fmtArs(toast.total_ars)}
              {toast.seller_name ? ` · ${toast.seller_name}` : ''}
            </p>
            <Link
              to={`/admin/orders?highlight=${encodeURIComponent(toast.public_id)}`}
              onClick={() => setToast(null)}
              className="mt-2 inline-block text-xs font-medium text-gold-soft hover:text-gold underline underline-offset-2"
            >
              Ver orden →
            </Link>
          </div>
          <button
            type="button"
            onClick={() => setToast(null)}
            className="text-cream/40 hover:text-cream/80 text-lg leading-none mt-0.5 shrink-0"
            aria-label="Cerrar"
          >
            ×
          </button>
        </div>
      )}
      {/* Sidebar — solo desktop */}
      <aside className={`hidden md:flex ${collapsed ? 'w-[72px]' : 'w-64'} shrink-0 border-r border-gold/10 bg-ink-soft/40 flex-col relative transition-[width] duration-200`}>
        <button
          type="button"
          onClick={() => setCollapsed((c) => !c)}
          aria-label={collapsed ? 'Expandir menú' : 'Colapsar menú'}
          title={collapsed ? undefined : 'Colapsar menú'}
          {...sideTip.bind('Expandir menú')}
          className="absolute -right-3 top-6 z-10 flex h-6 w-6 items-center justify-center rounded-full border border-gold/30 bg-ink-soft text-cream/60 hover:text-gold hover:border-gold/50 shadow transition"
        >
          <ChevronLeft className={`h-3.5 w-3.5 transition-transform ${collapsed ? 'rotate-180' : ''}`} strokeWidth={2} aria-hidden />
        </button>

        <div className={`border-b border-gold/10 ${collapsed ? 'px-3 py-3 flex justify-center' : 'px-5 py-3.5'}`}>
          {collapsed ? (
            <img src="/icon-512.png" alt="" className="h-7 w-7 object-contain" />
          ) : (
            <>
              <Logo className="h-8 w-auto" />
              <p className="text-[11px] text-cream/50 mt-1">Panel administrativo</p>
            </>
          )}
        </div>

        <nav ref={navRef} className="flex-1 min-h-0 overflow-y-auto px-3 py-2.5 space-y-0.5 relative">
          {navIndicator && (
            <div
              aria-hidden
              className="absolute inset-x-0 rounded-xl bg-gold/10 transition-[top,height] duration-300 ease-out"
              style={{ top: navIndicator.top, height: navIndicator.height }}
            />
          )}
          {navItems.map((item, i) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              {...sideTip.bind(item.label)}
              className={({ isActive }) =>
                `relative z-10 flex items-center gap-3 px-2 py-1.5 rounded-xl text-sm transition ${collapsed ? 'justify-center' : ''} ${
                  isActive
                    ? 'text-gold font-medium'
                    : 'text-cream/70 hover:bg-gold/5 hover:text-cream'
                }`
              }
            >
              {({ isActive }) => (
                <>
                  <NavIconBox icon={item.Icon} active={isActive} size="side" tone={i} badge={collapsed && item.to === '/admin/orders' ? newOrdersCount : undefined} />
                  {!collapsed && (
                    <span className="flex-1 flex items-center gap-2">
                      {item.label}
                      {item.to === '/admin/orders' && newOrdersCount > 0 && (
                        <span className="rounded-full bg-gold px-1.5 py-0.5 text-[10px] font-bold text-ink leading-none">
                          {newOrdersCount > 9 ? '9+' : newOrdersCount}
                        </span>
                      )}
                    </span>
                  )}
                </>
              )}
            </NavLink>
          ))}
        </nav>

        <div className="px-3 py-2.5 border-t border-gold/10">
          <button
            type="button"
            onClick={handlePreviewSite}
            disabled={previewLoading}
            {...sideTip.bind('Ver sitio')}
            className="w-full flex items-center justify-center gap-1.5 px-3 py-1.5 mb-2 rounded-xl border border-gold/30 bg-gold/[0.06] text-sm text-gold-soft shadow-sm shadow-black/20 hover:bg-gold/15 active:scale-[0.98] transition disabled:opacity-50"
          >
            {collapsed ? <ExternalLink className="h-4 w-4" strokeWidth={1.8} aria-hidden /> : (previewLoading ? 'Abriendo...' : <>Ver sitio <ExternalLink className="h-3.5 w-3.5" strokeWidth={1.8} aria-hidden /></>)}
          </button>
          {me && !collapsed && (
            <div className="px-3 mb-2">
              <p className="text-sm text-cream break-all">{me.admin.email}</p>
              <p className="text-[10px] uppercase tracking-wider text-gold-soft">{me.admin.role}</p>
            </div>
          )}
          <button
            type="button"
            onClick={handleSignOut}
            {...sideTip.bind('Cerrar sesión')}
            className={`w-full flex items-center gap-2 px-3 py-1.5 rounded-xl text-sm text-cream/60 hover:bg-bordeaux-deep/30 hover:text-cream transition ${collapsed ? 'justify-center' : ''}`}
          >
            <LogOut className="h-4 w-4 shrink-0" strokeWidth={1.8} aria-hidden />
            {!collapsed && 'Cerrar sesión'}
          </button>
        </div>
        {sideTip.node}
      </aside>

      <div className="flex-1 min-w-0 flex flex-col overflow-hidden">
        {/* Header móvil */}
        <header className="md:hidden sticky top-0 z-30 border-b border-gold/15 bg-ink/80 backdrop-blur-xl" style={{ paddingTop: 'env(safe-area-inset-top, 0px)', paddingLeft: 'env(safe-area-inset-left, 0px)', paddingRight: 'env(safe-area-inset-right, 0px)' }}>
          <div className="flex h-[48px] items-center justify-between gap-2 px-4">
            <Logo className="h-8 w-auto shrink-0" />
            <div className="flex min-w-0 flex-1 items-center justify-end gap-2">
              {me && <p className="min-w-0 truncate text-[11px] text-cream/50">{me.admin.email}</p>}
              <button
                type="button"
                onClick={handlePreviewSite}
                disabled={previewLoading}
                aria-label="Ver sitio"
                className="inline-flex h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-gold/35 bg-gold/[0.06] px-3 text-xs font-medium text-gold-soft active:scale-95 transition disabled:opacity-50"
              >
                {previewLoading ? '...' : <>Sitio <ExternalLink className="h-3 w-3" strokeWidth={2} aria-hidden /></>}
              </button>
              <button
                type="button"
                onClick={handleSignOut}
                aria-label="Cerrar sesión"
                title="Cerrar sesión"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-cream/15 text-cream/60 active:scale-95 active:bg-gold/10 transition"
              >
                <LogOut className="h-4 w-4" strokeWidth={1.8} aria-hidden />
              </button>
            </div>
          </div>
          <div aria-hidden className="pointer-events-none absolute inset-x-0 -bottom-px h-px bg-gradient-to-r from-transparent via-gold/40 to-transparent" />
        </header>

        <main ref={mainRef} className="flex-1 min-w-0 overflow-y-auto overflow-x-hidden pb-24 md:pb-0">
          <InstallAppBanner app="admin" />
          <div key={location.pathname} className="animate-page-enter">
            <Outlet />
          </div>
        </main>
      </div>

      <BottomNavAdmin items={navItems} newOrdersCount={newOrdersCount} />
      {me && <AssistantWidget role={me.admin.role} />}
    </div>
  );
}
