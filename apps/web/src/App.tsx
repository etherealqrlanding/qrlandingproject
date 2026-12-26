import { useEffect, useState } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useRefCapture } from './hooks/useRefCapture';
import { useScrollToAlerts } from './hooks/useScrollToAlerts';
import { AdminAuthProvider } from './hooks/useAdminAuth';
import { SellerAuthProvider } from './hooks/useSellerAuth';
import SellerWelcomeModal from './components/SellerWelcomeModal';
import AccessGate from './components/AccessGate';
import ConnectionScreen from './components/ConnectionScreen';
import { LoadingScreen } from './components/Spinner';
import { api, ApiError } from './lib/api';
import { getStoredRef, clearRef, storeRef } from './lib/referral';

import Home from './pages/Home';
import ShowsList from './pages/ShowsList';
import ProductPage from './pages/ProductPage';
import About from './pages/About';
import Faq from './pages/Faq';
import Terms from './pages/Terms';
import Contact from './pages/Contact';
import CheckoutReturn from './pages/CheckoutReturn';
import PixCheckoutPage from './pages/PixCheckoutPage';
import PaywaySandboxPage from './pages/PaywaySandboxPage';
import VerifyOrder from './pages/VerifyOrder';
import Navbar from './components/Navbar';
import NightSky from './components/NightSky';
import Footer from './components/Footer';
import BottomNavPublic from './components/BottomNavPublic';

import AdminLogin from './pages/admin/AdminLogin';
import AdminLayout from './components/admin/AdminLayout';
import ProtectedRoute from './components/admin/ProtectedRoute';
import HotelsList from './pages/admin/HotelsList';
import AdminDashboard from './pages/admin/AdminDashboard';
import ProductsList from './pages/admin/ProductsList';
import ProductForm from './pages/admin/ProductForm';
import BulkCapacityPage from './pages/admin/BulkCapacityPage';
import SellersList from './pages/admin/SellersList';
import SellerForm from './pages/admin/SellerForm';
import AdminsList from './pages/admin/AdminsList';
import HoldsList from './pages/admin/HoldsList';
import OrdersList from './pages/admin/OrdersList';
import OrderDetail from './pages/admin/OrderDetail';
import OrdersArchive from './pages/admin/OrdersArchive';
import SettingsPage from './pages/admin/SettingsPage';
import ContentPage from './pages/admin/ContentPage';

import SellerLogin from './pages/seller/SellerLogin';
import SellerLayout from './components/seller/SellerLayout';
import ProtectedSellerRoute from './components/seller/ProtectedSellerRoute';
import SellerDashboard from './pages/seller/SellerDashboard';
import SellerOrders from './pages/seller/SellerOrders';
import SellerAccount from './pages/seller/SellerAccount';
import SellerBooking from './pages/seller/SellerBooking';
import SellerNotifications from './pages/seller/SellerNotifications';
import SellerCatalog from './pages/seller/SellerCatalog';
import SellerHelp from './pages/seller/SellerHelp';
import SellerGuide from './pages/seller/SellerGuide';
import SellerSettings from './pages/seller/SellerSettings';
import SellerArchive from './pages/seller/SellerArchive';
import SellerTeam from './pages/seller/SellerTeam';
import ActionPage from './pages/ActionPage';
import ResetMemberPinPage from './pages/ResetMemberPinPage';
import ResetAdminPinPage from './pages/ResetAdminPinPage';

export default function App() {
  const location = useLocation();
  // Todo aviso de error que aparece fuera de la vista se trae a pantalla (ver useScrollToAlerts).
  useScrollToAlerts();
  const isAdminRoute = location.pathname.startsWith('/admin');
  const isSellerRoute = location.pathname.startsWith('/seller');
  const isActionRoute = location.pathname.startsWith('/accion/');
  const isResetPinRoute = location.pathname.startsWith('/reset-pin/');
  const isResetAdminPinRoute = location.pathname.startsWith('/reset-admin-pin/');

  useEffect(() => {
    // Si venimos del selector rápido de la home con un servicio elegido (?option=),
    // no reseteamos el scroll: ProductPage lleva la vista directo a ese servicio.
    if (new URLSearchParams(location.search).has('option')) return;
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
  }, [location.pathname]);

  if (isActionRoute) {
    return (
      <Routes>
        <Route path="/accion/:token" element={<ActionPage />} />
      </Routes>
    );
  }

  if (isResetPinRoute) {
    return (
      <Routes>
        <Route path="/reset-pin/:token" element={<ResetMemberPinPage />} />
      </Routes>
    );
  }

  if (isResetAdminPinRoute) {
    return (
      <Routes>
        <Route path="/reset-admin-pin/:token" element={<ResetAdminPinPage />} />
      </Routes>
    );
  }

  if (isAdminRoute) {
    return (
      <AdminAuthProvider>
        <Routes>
          <Route path="/admin/login" element={<AdminLogin />} />
          <Route
            path="/admin"
            element={<ProtectedRoute><AdminLayout /></ProtectedRoute>}
          >
            <Route index element={<AdminDashboard />} />
            <Route path="products" element={<ProductsList />} />
            <Route path="products/new" element={<ProductForm />} />
            <Route path="products/bulk-capacity" element={<BulkCapacityPage />} />
            <Route path="products/:id" element={<ProductForm />} />
            <Route path="sellers" element={<SellersList />} />
            <Route path="sellers/new" element={<SellerForm />} />
            <Route path="sellers/:id" element={<SellerForm />} />
            <Route path="admins" element={<AdminsList />} />
            <Route path="holds" element={<HoldsList />} />
            <Route path="hotels" element={<HotelsList />} />
            <Route path="orders" element={<OrdersList />} />
            <Route path="archivo" element={<OrdersArchive />} />
            <Route path="orders/archivo" element={<Navigate to="/admin/archivo" replace />} />
            <Route path="orders/:publicId" element={<OrderDetail />} />
            <Route path="content" element={<ContentPage />} />
            <Route path="settings" element={<SettingsPage />} />
          </Route>
        </Routes>
      </AdminAuthProvider>
    );
  }

  if (isSellerRoute) {
    return (
      <SellerAuthProvider>
        <Routes>
          <Route path="/seller/login" element={<SellerLogin />} />
          <Route
            path="/seller"
            element={<ProtectedSellerRoute><SellerLayout /></ProtectedSellerRoute>}
          >
            <Route index element={<SellerDashboard />} />
            <Route path="catalogo" element={<SellerCatalog />} />
            <Route path="ventas" element={<SellerOrders />} />
            <Route path="equipo" element={<SellerTeam />} />
            <Route path="mi-cuenta" element={<SellerAccount />} />
            {/* Dirección anterior: la llevan los avisos push ya enviados y los accesos guardados */}
            <Route path="liquidaciones" element={<Navigate to="/seller/mi-cuenta" replace />} />
            <Route path="nueva-reserva" element={<SellerBooking />} />
            <Route path="notificaciones" element={<SellerNotifications />} />
            <Route path="archivo" element={<SellerArchive />} />
            <Route path="configuracion" element={<SellerSettings />} />
            <Route path="guia" element={<SellerGuide />} />
            <Route path="ayuda" element={<SellerHelp />} />
          </Route>
        </Routes>
      </SellerAuthProvider>
    );
  }

  return <PublicApp />;
}

function MaintenanceScreen() {
  // La ve el turista: va traducida como el resto de la landing.
  const { t } = useTranslation();
  return (
    <div className="min-h-[100dvh] flex flex-col items-center justify-center bg-ink px-6 text-center">
      <p className="text-5xl mb-6">🔧</p>
      <h1 className="font-display text-3xl md:text-4xl text-cream mb-3">{t('nav.maintenance_title')}</h1>
      <p className="text-cream/60 max-w-sm text-sm leading-relaxed">
        {t('nav.maintenance_text')}
      </p>
      <p className="mt-6 text-xs text-cream/30 uppercase tracking-widest">Tango QR</p>
    </div>
  );
}

type GateState = 'checking' | 'ok' | 'missing' | 'invalid' | 'offline';

function PublicApp() {
  const { freshCode, freshTick, resolving } = useRefCapture();
  const location = useLocation();
  const [welcomeCode, setWelcomeCode] = useState<string | null>(null);
  const [gate, setGate] = useState<GateState>('checking');
  const [maintenance, setMaintenance] = useState<boolean>(false);
  const [reintento, setReintento] = useState(0);

  useEffect(() => {
    if (freshCode) setWelcomeCode(freshCode);
  }, [freshCode, freshTick]);

  // Chequeo de modo mantenimiento (fail open: si falla la llamada, el sitio sigue visible).
  useEffect(() => {
    api.status.maintenance()
      .then((s) => setMaintenance(s.maintenance))
      .catch(() => {});
  }, []);

  // Exclusividad de venta: solo se accede con el código de un vendedor activo.
  useEffect(() => {
    const code = getStoredRef();
    if (!code) { setGate('missing'); return; }
    let cancelled = false;
    setGate('checking');
    api.checkout.sellerInfo(code)
      .then(() => { if (!cancelled) setGate('ok'); })
      .catch((err) => {
        if (cancelled) return;
        // 404 (no existe) o 410 (inactivo) => código inválido: limpiamos y bloqueamos.
        if (err instanceof ApiError && (err.status === 404 || err.status === 410)) {
          clearRef();
          setGate('invalid');
        } else {
          // Cualquier otro error también bloquea (fail closed), pero sin pedirle un código a quien ya
          // lo tiene: es la conexión o el servidor despertando.
          setGate('offline');
        }
      });
    return () => { cancelled = true; };
  }, [freshTick, reintento]);

  // Sin conexión se vuelve a probar solo.
  useEffect(() => {
    if (gate !== 'offline') return;
    const timer = setTimeout(() => setReintento((n) => n + 1), 5000);
    return () => clearTimeout(timer);
  }, [gate]);

  // Los retornos de pago (/checkout/*) siempre pasan, para no atrapar al que vuelve de MP.
  // La verificación (/verificar/*) también: la abre la casa de tango desde el QR del
  // voucher, no tiene por qué tener un código de vendedor guardado.
  const isCheckoutReturn = location.pathname.startsWith('/checkout');
  const isVerifyPage = location.pathname.startsWith('/verificar');
  if (!isCheckoutReturn && !isVerifyPage) {
    if (maintenance) return <MaintenanceScreen />;
    // Mientras se traduce el alias del link, no se muestra el muro de acceso (parpadearía pidiendo un código).
    if (gate === 'checking' || resolving) return <LoadingScreen />;
    if (gate === 'offline') return <ConnectionScreen onRetry={() => setReintento((n) => n + 1)} />;
    if (gate === 'missing' || gate === 'invalid') {
      return (
        <AccessGate
          reason={gate === 'invalid' ? 'invalid' : 'missing'}
          onValid={(code) => { storeRef(code); setWelcomeCode(code); setGate('ok'); }}
        />
      );
    }
  }

  return (
    // relative isolate: el fondo nocturno (fixed, -z-10) queda detrás de todo lo de adentro, header y
    // footer incluidos, sin irse detrás del body.
    <div className="relative isolate min-h-[100dvh] flex flex-col pb-24 md:pb-0">
      <NightSky />
      <Navbar />
      <main className="flex-1">
        <div key={location.pathname} className="animate-page-enter">
          <Routes>
            <Route path="/" element={<Home />} />
            <Route path="/shows" element={<ShowsList />} />
            <Route path="/shows/:slug" element={<ProductPage />} />
            <Route path="/nosotros" element={<About />} />
            <Route path="/preguntas-frecuentes" element={<Faq />} />
            <Route path="/terminos-y-condiciones" element={<Terms />} />
            <Route path="/contacto" element={<Contact />} />
            <Route path="/verificar/:publicId" element={<VerifyOrder />} />
            <Route path="/checkout/pix" element={<PixCheckoutPage />} />
            {import.meta.env.DEV && <Route path="/checkout/payway-sandbox" element={<PaywaySandboxPage />} />}
            <Route path="/checkout/success" element={<CheckoutReturn variant="success" />} />
            <Route path="/checkout/pending" element={<CheckoutReturn variant="pending" />} />
            <Route path="/checkout/failure" element={<CheckoutReturn variant="failure" />} />
            <Route path="/checkout/cash" element={<CheckoutReturn variant="cash" />} />
          </Routes>
        </div>
      </main>
      <Footer />
      {welcomeCode && (
        <SellerWelcomeModal code={welcomeCode} onClose={() => setWelcomeCode(null)} />
      )}
      <BottomNavPublic />
    </div>
  );
}
