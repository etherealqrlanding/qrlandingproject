import RotatingSubtitle from '../../components/ui/RotatingSubtitle';
import { hoyBuenosAires } from '../../lib/fechas';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { sellerApi, SellerApiError, SELLER_NOTIFICATION_EVENT, type SellerOrder, type SellerPendingAddon, type SellerMember } from '../../lib/sellerApi';
import DetailRow from '../../components/DetailRow';
import AttributionPicker from '../../components/seller/AttributionPicker';
import PendingAttributionRequests from '../../components/seller/PendingAttributionRequests';
import MemberPinGate, { isMemberPinMissing } from '../../components/seller/MemberPinGate';
import OrderMemberGate from '../../components/seller/OrderMemberGate';
import DateRangePicker from '../../components/DateRangePicker';
import SimpleSelect from '../../components/SimpleSelect';
import Collapse from '../../components/Collapse';
import { useSellerAuth } from '../../hooks/useSellerAuth';

// Modificar y cancelar una reserva son lo que más usa el recomendador: dos botones grandes, uno al lado del otro,
// con su ícono y una línea que explica qué hace cada uno (19/12). Reemplaza a los dos botones largos apilados.
function OrderChangeActions({ modBlockedMsg, cancelBlockedMsg, modDisabled, cancelDisabled, canceling, onModify, onCancel }: Readonly<{
  modBlockedMsg: string | null; cancelBlockedMsg: string | null;
  modDisabled: boolean; cancelDisabled: boolean; canceling: boolean;
  onModify: () => void; onCancel: () => void;
}>) {
  const tile = 'group flex min-h-[112px] flex-col items-center justify-center gap-1.5 rounded-2xl border px-3 py-4 text-center transition active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-40 disabled:active:scale-100';
  return (
    <div className="mt-3 pt-3 border-t border-gold/10">
      <div className="grid grid-cols-2 gap-3">
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); onModify(); }}
          disabled={modDisabled}
          className={`${tile} border-gold/45 bg-gradient-to-b from-gold/15 to-gold/5 hover:border-gold/80 hover:from-gold/25 shadow-[0_6px_18px_-10px_rgba(200,168,90,0.7)]`}
        >
          <span className="flex h-10 w-10 items-center justify-center rounded-xl border border-gold/40 bg-gold/15 text-gold transition group-hover:bg-gold/25">
            <Pencil className="h-5 w-5" strokeWidth={1.9} aria-hidden />
          </span>
          <span className="text-sm font-semibold text-cream">Modificar</span>
          <span className="text-[11px] leading-tight text-cream/55">Pasajeros, traslado o fecha</span>
        </button>
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); onCancel(); }}
          disabled={cancelDisabled}
          className={`${tile} border-red-500/35 bg-gradient-to-b from-red-500/12 to-red-500/[0.04] hover:border-red-400/70 hover:from-red-500/20`}
        >
          <span className="flex h-10 w-10 items-center justify-center rounded-xl border border-red-500/35 bg-red-500/10 text-red-300 transition group-hover:bg-red-500/20">
            <XCircle className="h-5 w-5" strokeWidth={1.9} aria-hidden />
          </span>
          <span className="text-sm font-semibold text-cream">{canceling ? 'Cancelando…' : 'Cancelar'}</span>
          <span className="text-[11px] leading-tight text-cream/55">Anula la reserva</span>
        </button>
      </div>
      {modBlockedMsg && <p className="mt-2 text-[11px] text-amber-400">Modificar: {modBlockedMsg}</p>}
      {cancelBlockedMsg && cancelBlockedMsg !== modBlockedMsg && <p className="mt-1 text-[11px] text-amber-400">Cancelar: {cancelBlockedMsg}</p>}
    </div>
  );
}

function isWindowBlocked(hours: number | null, serviceDate: string): boolean {
  if (!hours) return false;
  const [y, m, d] = serviceDate.split('-').map(Number);
  const serviceMidnightUtcMs = Date.UTC(y, m - 1, d, 3, 0, 0); // medianoche BsAs = 03:00 UTC
  const hoursUntilService = (serviceMidnightUtcMs - Date.now()) / (60 * 60 * 1000);
  return hoursUntilService < hours;
}

// Mismo criterio que el servidor (orderChangeLogic.ts): terminado el día del show en Buenos
// Aires, la reserva solo la corrige el administrador.
function showPassed(serviceDate: string): boolean {
  return serviceDate.slice(0, 10) < hoyBuenosAires();
}
const SHOW_PASSED_MSG = 'El show ya pasó: cualquier corrección la hace el administrador.';

function windowBlockMsg(hours: number | null): string {
  return `Se requieren al menos ${hours} hs de anticipación al servicio.`;
}
import ModifyReservationModal from '../../components/admin/ModifyReservationModal';
import OrderHistory from '../../components/OrderHistory';
import type { OrderEvent } from '../../lib/orderEvents';
import { paymentLabel } from '../../lib/paymentLabels';
import { cashNetArs, cashNetUsd } from '../../lib/cashNet';
import BackClose from '../../components/BackClose';
import { notifyError } from '../../lib/dialogs';
import { ChevronRight, ClipboardList, Pencil, XCircle } from 'lucide-react';
import IconBox from '../../components/ui/IconBox';
import { numeroReserva } from '../../lib/formato';
import ModalClose from '../../components/ModalClose';
import { toast } from '../../lib/toast';

// Estado mostrado al vendedor según método de pago + sub-estado real de la orden:
//  - Pendiente: reservó, todavía no se cobró.
//  - Cobrada:   efectivo cobrado por el vendedor, neto aún no rendido.
//  - Rendida:   efectivo cobrado y neto ya rendido al operador.
//  - Pagada:    Mercado Pago confirmado.
//  - Caducada:  efectivo no cobrado dentro de las 24 hs (cancelada automáticamente).
type DerivedKey = 'pending' | 'collected' | 'settled' | 'paid' | 'expired' | 'cancelled' | 'refunded' | 'failed';

const STATUS_CLASS: Record<DerivedKey, string> = {
  pending: 'bg-amber-400/10 text-amber-300 border border-amber-400/30',
  collected: 'bg-sky-400/10 text-sky-300 border border-sky-400/30',
  settled: 'bg-emerald-400/10 text-emerald-300 border border-emerald-400/30',
  paid: 'bg-emerald-400/10 text-emerald-300 border border-emerald-400/30',
  expired: 'bg-cream/[0.04] text-cream/45 border border-cream/15',
  cancelled: 'bg-cream/[0.04] text-cream/45 border border-cream/15',
  refunded: 'bg-blue-400/10 text-blue-300 border border-blue-400/30',
  failed: 'bg-bordeaux-light/10 text-bordeaux-light border border-bordeaux-light/35',
};

const STATUS_FILTER_OPTIONS = [
  { value: '', label: 'Todas' },
  { value: 'pending', label: 'Pendientes' },
  { value: 'collected', label: 'Cobradas' },
  { value: 'settled', label: 'Rendidas' },
  { value: 'paid', label: 'Pagadas (online)' },
  { value: 'expired', label: 'Caducadas' },
  { value: 'cancelled', label: 'Canceladas' },
];

const DERIVED_LABEL: Record<DerivedKey, string> = {
  pending: 'Pendiente',
  collected: 'Cobrada',
  settled: 'Rendida',
  paid: 'Pagada',
  expired: 'Caducada',
  cancelled: 'Cancelada',
  refunded: 'Reembolsada',
  failed: 'Fallida',
};

function derivedStatus(o: SellerOrder): { key: DerivedKey; label: string; cls: string } {
  let key: DerivedKey;
  if (o.status === 'expired') key = 'expired';
  else if (o.status === 'cancelled') key = 'cancelled';
  else if (o.status === 'refunded') key = 'refunded';
  else if (o.status === 'failed') key = 'failed';
  else if (o.status === 'pending') key = 'pending';
  else if (o.payment_method === 'cash') key = o.net_settled_at ? 'settled' : 'collected';
  else key = 'paid';
  return { key, label: DERIVED_LABEL[key], cls: STATUS_CLASS[key] };
}

const TERMINAL_STATUSES = ['cancelled', 'refunded', 'expired', 'failed'];

// El vendedor puede archivar a mano: (a) algo que había restaurado y quiere volver a
// mandar al archivo, o (b) una orden ya cancelada/reintegrada/vencida/fallida que
// todavía sigue en "Órdenes" porque no pasaron los días configurados de archivado
// automático — no tiene por qué esperar esa ventana si ya no la necesita a la vista.
function canArchiveManually(o: SellerOrder): boolean {
  return Boolean(o.restored_at) || TERMINAL_STATUSES.includes(o.status);
}
function archiveButtonLabel(o: SellerOrder, archiving: boolean): string {
  if (archiving) return 'Archivando...';
  return o.restored_at ? 'Volver a archivar' : 'Archivar ahora';
}

// Además del estado (que siempre se muestra), a lo sumo UNA etiqueta secundaria por
// fila — mostrar varias hacía quebrar la línea y rompía la tabla. Prioridad: lo más
// inusual/alertante primero (restaurada, reducida) antes que lo puramente informativo
// (efectivo, manual), que ya se puede ver al expandir la orden.
type ExtraBadgeKey = 'restored' | 'reduced' | 'cash' | 'manual';

function topExtraBadge(o: SellerOrder, includePayment: boolean): ExtraBadgeKey | null {
  if (o.restored_at) return 'restored';
  if (o.was_reduced) return 'reduced';
  if (includePayment) {
    if (o.payment_method === 'cash') return 'cash';
    if (o.utm_source === 'seller_portal') return 'manual';
  }
  return null;
}

// El portal muestra la plata en pesos (el negocio opera en ARS).
function fmtArs(ars: number) {
  return `ARS ${Math.round(ars).toLocaleString('es-AR')}`;
}

function fmtUsd(usd: number) {
  return `USD ${usd.toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

// Comisión efectiva en ARS: usa el valor guardado si existe; si no (órdenes sin precio neto
// configurado), recalcula desde commission_percent_snapshot × total_ars.
function effectiveCommissionArs(o: SellerOrder): number {
  if (o.commission_amount_ars > 0 || o.net_total_usd != null) return o.commission_amount_ars;
  if (o.commission_percent_snapshot != null && o.commission_percent_snapshot > 0) {
    return Math.round(o.total_ars * o.commission_percent_snapshot / 100);
  }
  return 0;
}

// Neto a rendir formateado: si ya se cobró en USD, se muestra directo en dólares
// (sin convertir) porque el vendedor tiene los dólares en mano; si no, en ARS.
function netDisplay(o: SellerOrder): string {
  if (o.cash_collected_currency === 'USD') return fmtUsd(cashNetUsd(o));
  return fmtArs(cashNetArs(o));
}

function fmtDate(iso: string) {
  // service_date llega como fecha pura "YYYY-MM-DD" (sin hora) -- parsearla tal cual
  // la toma como medianoche UTC, y en Argentina (UTC-3) eso cae en el día ANTERIOR
  // (ej. "2026-09-12" se mostraba como 11/09). Si no trae hora, se la agregamos para
  // que se interprete en horario local, no UTC.
  const withTime = iso.includes('T') ? iso : `${iso}T00:00:00`;
  return new Date(withTime).toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

function fmtDateTime(iso: string) {
  return new Date(iso).toLocaleString('es-AR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

// Para la tabla: "06/12 20:05" (la fecha de servicio ya muestra el año).
function fmtShortDateTime(iso: string) {
  return new Date(iso).toLocaleString('es-AR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
}

function paxLabel(adults: number, children: number, infants = 0) {
  const parts = [`${adults} adulto${adults !== 1 ? 's' : ''}`];
  if (children > 0) parts.push(`${children} menor${children !== 1 ? 'es' : ''}`);
  if (infants > 0) parts.push(`${infants} infante${infants !== 1 ? 's' : ''}`);
  return parts.join(' · ');
}

// Deriva original/actual/sumados a partir de los eventos cargados. Devuelve null
// en original/added cuando no hay eventos o la orden no fue modificada.
function paxDetail(o: SellerOrder, events?: OrderEvent[]) {
  const current = paxLabel(o.adults ?? 0, o.children ?? 0, o.infants ?? 0);
  if (!events || (!o.was_reduced && !o.has_paid_addon)) return { current, original: null, added: null };
  const modEvent = [...events].reverse().find(
    (e) => e.event_type === 'order_modified' && e.payload?.orig_adults != null,
  );
  // Solo se cuentan los eventos que representan el cambio YA aplicado a la orden --
  // 'addon_cash_created'/pending llevan el mismo extra_adults/extra_children que su
  // 'addon_cash_collected' correspondiente (o el pago MP su 'addon_paid'), así que
  // sumar todos los eventos duplicaba cada ampliación en efectivo (registrada + cobrada).
  const appliedEvents = events.filter((e) => ['addon_cash_collected', 'addon_paid'].includes(e.event_type));
  const extraAdults = appliedEvents.reduce((sum, e) => sum + Number(e.payload?.extra_adults ?? 0), 0);
  const extraChildren = appliedEvents.reduce((sum, e) => sum + Number(e.payload?.extra_children ?? 0), 0);
  const extraInfants = appliedEvents.reduce((sum, e) => sum + Number(e.payload?.extra_infants ?? 0), 0)
    + events.filter((e) => e.event_type === 'order_increased_free')
      .reduce((sum, e) => sum + Number(e.payload?.new_infants ?? 0) - Number(e.payload?.orig_infants ?? 0), 0);
  const original = modEvent
    ? paxLabel(Number(modEvent.payload!.orig_adults), Number(modEvent.payload!.orig_children), Number(modEvent.payload!.orig_infants ?? 0))
    : null;
  const addedParts = [
    extraAdults > 0 ? `+${extraAdults} ad` : '',
    extraChildren > 0 ? `+${extraChildren} men` : '',
    extraInfants > 0 ? `+${extraInfants} inf` : '',
  ].filter(Boolean);
  return { current, original, added: addedParts.length > 0 ? addedParts.join(' · ') : null };
}

export default function SellerOrders() {
  const [searchParams] = useSearchParams();
  const highlight = searchParams.get('highlight');
  const { me } = useSellerAuth();
  // Modo abierto (sellers.team_pin_required = false): ninguna acción sobre la orden
  // pide identificarse. Default true mientras carga `me`, para no dejar pasar nada
  // sin PIN por un instante en cuentas que sí lo requieren.
  const pinRequired = me?.team_pin_required ?? true;

  const [orders, setOrders] = useState<SellerOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<string>(''); // '' = Todas (default)
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [memberFilter, setMemberFilter] = useState<string>(''); // '' = todos
  const [expanded, setExpanded] = useState<number | null>(null);
  const [collecting, setCollecting] = useState<string | null>(null);
  const [confirmPublicId, setConfirmPublicId] = useState<string | null>(null);
  const [collectCurrency, setCollectCurrency] = useState<'ARS' | 'USD'>('ARS');
  const [collectError, setCollectError] = useState<string | null>(null);
  const [members, setMembers] = useState<SellerMember[]>([]);
  const [collectMemberId, setCollectMemberId] = useState<number | ''>('');
  const [collectMemberPin, setCollectMemberPin] = useState('');
  const [modifyOrder, setModifyOrder] = useState<SellerOrder | null>(null);
  const [eventsByOrder, setEventsByOrder] = useState<Record<string, OrderEvent[]>>({});
  const [addonsByOrder, setAddonsByOrder] = useState<Record<string, SellerPendingAddon[]>>({});
  const [addonBusy, setAddonBusy] = useState<string | null>(null);
  const [modifyWindow, setModifyWindow] = useState<number | null>(null);
  const [cancelWindow, setCancelWindow] = useState<number | null>(null);
  const [cancelingOrder, setCancelingOrder] = useState<string | null>(null);
  const [cancelConfirmOrder, setCancelConfirmOrder] = useState<SellerOrder | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [cancelMemberId, setCancelMemberId] = useState<number | ''>('');
  const [cancelMemberPin, setCancelMemberPin] = useState('');
  const [cancelAdminOverride, setCancelAdminOverride] = useState(false);
  const [archivingOrder, setArchivingOrder] = useState<string | null>(null);

  // Identidad ya validada por orden (public_id -> {memberId, pin}) — una vez que el
  // vendedor confirma su PIN una vez para una orden (por el gate dedicado o por
  // cualquiera de las acciones de abajo), el resto de las acciones sobre ESA misma
  // orden lo reusan en vez de volver a pedirlo. Vive solo en memoria — se pierde al
  // recargar la página, no se persiste en el navegador.
  const [unlockedMembers, setUnlockedMembers] = useState<Record<string, { memberId: number; pin: string }>>({});
  const markUnlocked = (publicId: string, memberId: number, pin: string) =>
    setUnlockedMembers((prev) => ({ ...prev, [publicId]: { memberId, pin } }));
  const relock = (publicId: string) =>
    setUnlockedMembers((prev) => { const next = { ...prev }; delete next[publicId]; return next; });

  // Misma idea que arriba, pero para cuando quien identifica la orden es el
  // administrador del vendedor (con su propio PIN) en vez de un sub-vendedor —
  // por ejemplo porque la persona correspondiente no está disponible.
  const [unlockedAdmin, setUnlockedAdmin] = useState<Record<string, string>>({});
  const markAdminUnlocked = (publicId: string, pin: string) =>
    setUnlockedAdmin((prev) => ({ ...prev, [publicId]: pin }));
  const relockAdmin = (publicId: string) =>
    setUnlockedAdmin((prev) => { const next = { ...prev }; delete next[publicId]; return next; });

  const reload = async () => {
    const data = await sellerApi.orders(filter || undefined);
    setOrders(data);
  };

  const loadAddons = (publicId: string) =>
    sellerApi.orderAddons(publicId)
      .then((ad) => setAddonsByOrder((prev) => ({ ...prev, [publicId]: ad })))
      .catch(() => {});

  // Al expandir una orden, traemos su histórico y sus ampliaciones pendientes.
  useEffect(() => {
    if (expanded == null) return;
    const o = orders.find((x) => x.order_id === expanded);
    if (!o) return;
    if (!eventsByOrder[o.public_id]) {
      sellerApi.orderEvents(o.public_id)
        .then((ev) => setEventsByOrder((prev) => ({ ...prev, [o.public_id]: ev })))
        .catch(() => {});
    }
    if (!addonsByOrder[o.public_id]) loadAddons(o.public_id);
  }, [expanded, orders, eventsByOrder, addonsByOrder]);

  const handleCollectAddon = async (orderPublicId: string, addonPublicId: string, member?: { seller_member_id: number; seller_member_pin: string }) => {
    setAddonBusy(addonPublicId);
    try {
      await sellerApi.collectAddon(addonPublicId, member);
      toast('Cobro de la ampliación confirmado', { detail: 'Los pasajeros nuevos ya figuran en la reserva y en lo que tenés que rendir.' });
      // Invalida el histórico cacheado: confirmar el cobro agrega un evento nuevo
      // ("cobro confirmado") que si no, quedaba sin verse hasta recargar la página entera.
      setEventsByOrder((prev) => { const next = { ...prev }; delete next[orderPublicId]; return next; });
      await reload();
      await loadAddons(orderPublicId);
    } catch (err) {
      notifyError((err as SellerApiError).message);
    } finally {
      setAddonBusy(null);
    }
  };

  const handleCancelAddon = async (orderPublicId: string, addonPublicId: string, member?: { seller_member_id: number; seller_member_pin: string }) => {
    setAddonBusy(addonPublicId);
    try {
      await sellerApi.cancelAddon(addonPublicId, member);
      toast('Ampliación anulada', { detail: 'Se liberó el cupo y la reserva queda como estaba.' });
      // Mismo motivo: cancelar también agrega un evento nuevo al histórico.
      setEventsByOrder((prev) => { const next = { ...prev }; delete next[orderPublicId]; return next; });
      await loadAddons(orderPublicId);
    } catch (err) {
      notifyError((err as SellerApiError).message);
    } finally {
      setAddonBusy(null);
    }
  };

  // Ampliaciones: cobrar/cancelar también quedan detrás del PIN si hay equipo cargado.
  // Sin equipo, se ejecuta directo (mismo comportamiento de siempre).
  const [addonPrompt, setAddonPrompt] = useState<{ orderPublicId: string; addonPublicId: string; action: 'collect' | 'cancel' } | null>(null);
  const [addonMemberId, setAddonMemberId] = useState<number | ''>('');
  const [addonMemberPin, setAddonMemberPin] = useState('');
  const [addonPromptError, setAddonPromptError] = useState<string | null>(null);

  const requestAddonAction = (orderPublicId: string, addonPublicId: string, action: 'collect' | 'cancel') => {
    const unlocked = unlockedMembers[orderPublicId];
    if (members.length === 0 || !pinRequired || unlocked) {
      const member = unlocked ? { seller_member_id: unlocked.memberId, seller_member_pin: unlocked.pin } : undefined;
      if (action === 'collect') handleCollectAddon(orderPublicId, addonPublicId, member);
      else handleCancelAddon(orderPublicId, addonPublicId, member);
      return;
    }
    setAddonPrompt({ orderPublicId, addonPublicId, action });
    setAddonMemberId('');
    setAddonMemberPin('');
    setAddonPromptError(null);
  };

  const confirmAddonAction = async () => {
    if (!addonPrompt) return;
    if (isMemberPinMissing(members, addonMemberId, addonMemberPin, pinRequired)) {
      setAddonPromptError('Elegí quién sos y tu PIN para confirmar.');
      return;
    }
    const member = { seller_member_id: addonMemberId as number, seller_member_pin: addonMemberPin };
    const { orderPublicId, addonPublicId, action } = addonPrompt;
    markUnlocked(orderPublicId, addonMemberId as number, addonMemberPin);
    setAddonPrompt(null);
    if (action === 'collect') await handleCollectAddon(orderPublicId, addonPublicId, member);
    else await handleCancelAddon(orderPublicId, addonPublicId, member);
  };

  const handleCancelOrder = (o: SellerOrder) => {
    setCancelConfirmOrder(o);
    setCancelReason('');
    setCancelError(null);
    setCancelMemberId('');
    setCancelMemberPin('');
    setCancelAdminOverride(false);
  };

  const handleCancelConfirm = async () => {
    if (!cancelConfirmOrder) return;
    const unlocked = unlockedMembers[cancelConfirmOrder.public_id];
    const adminUnlocked = unlockedAdmin[cancelConfirmOrder.public_id];
    if (!unlocked && !adminUnlocked) {
      if (cancelAdminOverride) {
        if (!/^\d{4,6}$/.test(cancelMemberPin)) {
          setCancelError('Ingresá el PIN de administrador (4-6 dígitos).');
          return;
        }
      } else if (isMemberPinMissing(members, cancelMemberId, cancelMemberPin, pinRequired)) {
        setCancelError('Elegí quién sos y tu PIN para confirmar.');
        return;
      }
    }
    setCancelingOrder(cancelConfirmOrder.public_id);
    setCancelError(null);
    try {
      const publicId = cancelConfirmOrder.public_id;
      const member = unlocked
        ? { seller_member_id: unlocked.memberId, seller_member_pin: unlocked.pin }
        : adminUnlocked
          ? { ...(cancelMemberId !== '' ? { seller_member_id: cancelMemberId } : {}), admin_pin: adminUnlocked }
          : cancelAdminOverride
            ? { ...(cancelMemberId !== '' ? { seller_member_id: cancelMemberId } : {}), admin_pin: cancelMemberPin }
            : (cancelMemberId !== '' ? { seller_member_id: cancelMemberId, seller_member_pin: cancelMemberPin } : undefined);
      await sellerApi.cancelOrder(publicId, cancelReason.trim() || undefined, member);
      toast('Reserva cancelada', { detail: 'Se liberó el cupo. Si ya habías cobrado, devolvele el dinero al pasajero.' });
      if (!unlocked && !adminUnlocked) {
        if (cancelAdminOverride) markAdminUnlocked(publicId, cancelMemberPin);
        else if (cancelMemberId !== '') markUnlocked(publicId, cancelMemberId, cancelMemberPin);
      }
      setCancelConfirmOrder(null);
      // Cancelar agrega un evento nuevo al histórico — sin esto, si se reabre la fila
      // después de cancelar, se seguía viendo el histórico viejo hasta recargar la página.
      setEventsByOrder((prev) => { const next = { ...prev }; delete next[publicId]; return next; });
      await reload();
      setExpanded(null);
    } catch (err) {
      setCancelError((err as SellerApiError).message);
    } finally {
      setCancelingOrder(null);
    }
  };

  const handleArchiveOrder = async (publicId: string) => {
    setArchivingOrder(publicId);
    try {
      await sellerApi.archiveOrder(publicId);
      toast('Orden archivada', { detail: 'No se borró: la podés restaurar cuando quieras.', action: { label: 'Ver archivo', to: '/seller/archivo' } });
      setEventsByOrder((prev) => { const next = { ...prev }; delete next[publicId]; return next; });
      await reload();
      setExpanded(null);
    } catch (err) {
      notifyError((err as SellerApiError).message);
    } finally {
      setArchivingOrder(null);
    }
  };

  // Reserva en efectivo SIN cobrar que además tiene una ampliación en efectivo pendiente: se cobra todo con un solo
  // botón (la ampliación no se puede cobrar antes que la reserva original, así que dos botones confundían).
  const jointCollect = (o: SellerOrder): { count: number; addonArs: number; totalArs: number } | null => {
    if (o.payment_method !== 'cash' || o.status !== 'pending') return null;
    const pend = (addonsByOrder[o.public_id] ?? []).filter((ad) => ad.payment_method === 'cash');
    if (pend.length === 0) return null;
    const addonArs = pend.reduce((t, ad) => t + Number(ad.charge_ars), 0);
    return { count: pend.length, addonArs, totalArs: Number(o.total_ars) + addonArs };
  };
  const collectButton = (o: SellerOrder, desktop: boolean) => {
    const joint = jointCollect(o);
    const btn = desktop
      ? 'w-full rounded-lg bg-gold px-4 py-3 text-sm font-semibold text-ink hover:bg-gold/90 transition-colors'
      : 'btn-primary w-full';
    return (
      <>
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); openCollectModal(o.public_id); }}
          className={btn}
        >
          {joint ? '✓ Confirmar cobro de todo (reserva + ampliación)' : '✓ Confirmar cobro en efectivo'}
        </button>
        {joint ? (
          <p className="mt-1.5 text-xs text-cream/55 text-center">
            Todavía no cobraste la reserva original: se cobra todo junto, con este botón. {fmtArs(Number(o.total_ars))} + ampliación {fmtArs(joint.addonArs)} = <strong className="text-gold">{fmtArs(joint.totalArs)}</strong>
          </p>
        ) : desktop ? (
          <p className="mt-1.5 text-xs text-cream/35 text-center">Confirmar envía el email al pasajero</p>
        ) : null}
      </>
    );
  };

  // Bloque reutilizable de ampliaciones pendientes (mobile + desktop).
  const renderAddons = (o: SellerOrder) => {
    const list = addonsByOrder[o.public_id];
    if (!list || list.length === 0) return null;
    return (
      <div className="mt-3 pt-3 border-t border-gold/10 space-y-2">
        <p className="text-[10px] uppercase tracking-wider text-amber-400 mb-1">Ampliaciones pendientes</p>
        {list.map((ad) => (
          <div key={ad.public_id} className="rounded-md border border-amber-500/20 bg-amber-950/10 p-3">
            <p className="text-sm text-cream/90">
              +{ad.extra_adults} ad{ad.extra_children > 0 ? ` · +${ad.extra_children} men` : ''}{(ad.extra_infants ?? 0) > 0 ? ` · +${ad.extra_infants} inf` : ''} —
              <strong className="text-gold"> {fmtArs(ad.charge_ars)}</strong>
              <span className="text-cream/40 text-xs"> · {ad.payment_method === 'cash' ? 'Efectivo' : 'Tarjeta'}</span>
            </p>
            {ad.add_transfer && (
              <p className="mt-1 text-xs text-gold-soft">
                🚐 Traslado a activar: {ad.transfer_hotel ?? 'sin hotel elegido'}{ad.transfer_room ? ` · Hab. ${ad.transfer_room}` : ''}
              </p>
            )}
            {ad.payment_method === 'cash' && jointCollect(o) ? (
              <div className="mt-2 space-y-2">
                <p className="text-xs text-amber-300/90">Se cobra junto con la reserva: usá el botón «Confirmar cobro de todo» de arriba.</p>
                <button type="button" onClick={(e) => { e.stopPropagation(); requestAddonAction(o.public_id, ad.public_id, 'cancel'); }}
                  disabled={addonBusy === ad.public_id}
                  className="w-full rounded-md border border-gold/20 px-3 py-2 text-sm text-cream/60 hover:border-gold/40 transition disabled:opacity-50">
                  Cancelar ampliación
                </button>
              </div>
            ) : ad.payment_method === 'cash' ? (
              <div className="mt-2 flex gap-2">
                <button type="button" onClick={(e) => { e.stopPropagation(); requestAddonAction(o.public_id, ad.public_id, 'collect'); }}
                  disabled={addonBusy === ad.public_id}
                  className="flex-1 rounded-md bg-gold px-3 py-2 text-sm font-semibold text-ink hover:bg-gold/90 transition disabled:opacity-50">
                  {addonBusy === ad.public_id ? '...' : '✓ Confirmar cobro'}
                </button>
                <button type="button" onClick={(e) => { e.stopPropagation(); requestAddonAction(o.public_id, ad.public_id, 'cancel'); }}
                  disabled={addonBusy === ad.public_id}
                  className="rounded-md border border-gold/20 px-3 py-2 text-sm text-cream/60 hover:border-gold/40 transition disabled:opacity-50">
                  Cancelar
                </button>
              </div>
            ) : (
              <div className="mt-2 space-y-2">
                <p className="text-xs text-cream/45">Le enviamos el link de pago al pasajero por email.</p>
                <button type="button" onClick={(e) => { e.stopPropagation(); requestAddonAction(o.public_id, ad.public_id, 'cancel'); }}
                  disabled={addonBusy === ad.public_id}
                  className="w-full rounded-md border border-gold/20 px-3 py-2 text-sm text-cream/60 hover:border-gold/40 transition disabled:opacity-50">
                  Cancelar ampliación
                </button>
              </div>
            )}
          </div>
        ))}
      </div>
    );
  };
  const highlightRowRef = useRef<HTMLTableRowElement | null>(null);

  // Auto-expand y scroll a la orden destacada una vez que carguen los datos
  useEffect(() => {
    if (!highlight || loading || orders.length === 0) return;
    const target = orders.find((o) => o.public_id === highlight);
    if (target) {
      setExpanded(target.order_id);
      setTimeout(() => {
        highlightRowRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 100);
    }
  }, [highlight, loading, orders]);

  const openCollectModal = (publicId: string) => {
    setConfirmPublicId(publicId);
    setCollectCurrency('ARS');
    setCollectMemberId('');
    setCollectMemberPin('');
    setCollectError(null);
  };

  const handleCollect = async (publicId: string) => {
    const unlocked = unlockedMembers[publicId];
    if (!unlocked && isMemberPinMissing(members, collectMemberId, collectMemberPin, pinRequired)) {
      setCollectError('Elegí quién cobró y su PIN para confirmar.');
      return;
    }
    setCollecting(publicId);
    setCollectError(null);
    try {
      const member = unlocked
        ? { seller_member_id: unlocked.memberId, seller_member_pin: unlocked.pin }
        : (collectMemberId !== '' ? { seller_member_id: collectMemberId, seller_member_pin: collectMemberPin } : undefined);
      const joint = orders.find((x) => x.public_id === publicId);
      const withAddons = joint ? jointCollect(joint) != null : false;
      const res = await sellerApi.collectCash(publicId, collectCurrency, member, withAddons);
      if (res.addon_warning) {
        notifyError(`La reserva quedó cobrada, pero la ampliación no: ${res.addon_warning}`);
      } else {
        toast(withAddons ? 'Cobro confirmado: la reserva y la ampliación quedaron pagadas' : 'Cobro confirmado: la reserva quedó pagada', {
          detail: withAddons
            ? 'Los pasajeros nuevos ya figuran en la reserva. El pasajero recibe su comprobante por email (es su entrada). Acordate de rendir el neto.'
            : 'El pasajero recibe su comprobante por email (es su entrada). Acordate de rendir el neto.',
          action: { label: 'Ver liquidaciones', to: '/seller/liquidaciones' },
        });
      }
      setEventsByOrder((prev) => { const next = { ...prev }; delete next[publicId]; return next; });
      setAddonsByOrder((prev) => { const next = { ...prev }; delete next[publicId]; return next; });
      if (!unlocked && collectMemberId !== '') markUnlocked(publicId, collectMemberId, collectMemberPin);
      setConfirmPublicId(null);
      setCollectMemberId('');
      setCollectMemberPin('');
      // Refrescar la lista
      const data = await sellerApi.orders(filter || undefined);
      setOrders(data);
      setExpanded(null);
    } catch (err) {
      setCollectError((err as SellerApiError).message);
    } finally {
      setCollecting(null);
    }
  };

  // Traemos todas las órdenes y filtramos en el cliente por estado derivado
  // (Cobrada/Rendida son sub-estados de 'paid', no se pueden filtrar server-side).
  const loadOrders = (showSpinner: boolean) => {
    if (showSpinner) setLoading(true);
    setError(null);
    Promise.all([sellerApi.orders(), sellerApi.operationWindows()])
      .then(([data, windows]) => {
        setOrders(data);
        setModifyWindow(windows.modify);
        setCancelWindow(windows.cancel);
        if (showSpinner) setExpanded(null);
      })
      .catch((err) => setError((err as SellerApiError).message))
      .finally(() => { if (showSpinner) setLoading(false); });
  };

  useEffect(() => {
    loadOrders(true);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    sellerApi.members.list().then((list) => setMembers(list.filter((m) => m.is_active))).catch(() => {});
  }, []);

  // Push en vivo: cualquier notificación (venta nueva, ampliación, rendición, reserva
  // modificada por el equipo) puede afectar esta lista — la refrescamos sola en vez
  // de esperar a que el vendedor recargue a mano. Sin spinner para no interrumpir
  // si está mirando/expandiendo una fila.
  useEffect(() => {
    const handler = () => loadOrders(false);
    window.addEventListener(SELLER_NOTIFICATION_EVENT, handler);
    return () => window.removeEventListener(SELLER_NOTIFICATION_EVENT, handler);
  }, []);

  const visible = useMemo(() => {
    let list = orders;
    if (filter) list = list.filter((o) => derivedStatus(o).key === filter);
    if (dateFrom) list = list.filter((o) => o.created_at.slice(0, 10) >= dateFrom);
    if (dateTo) list = list.filter((o) => o.created_at.slice(0, 10) <= dateTo);
    if (memberFilter) list = list.filter((o) => String(o.seller_member_id ?? '') === memberFilter);
    return list;
  }, [orders, filter, dateFrom, dateTo, memberFilter]);

  const hasActiveFilters = Boolean(filter || dateFrom || dateTo || memberFilter);
  function clearFilters() { setFilter(''); setDateFrom(''); setDateTo(''); setMemberFilter(''); }

  const memberFilterOptions = useMemo(
    () => [{ value: '', label: 'Todos (equipo)' }, ...members.map((m) => ({ value: String(m.id), label: m.name }))],
    [members],
  );

  const pendingOrder = confirmPublicId
    ? orders.find((o) => o.public_id === confirmPublicId)
    : null;

  return (
    <>
    {modifyOrder && (
      <ModifyReservationModal
        order={{
          public_id: modifyOrder.public_id,
          payment_method: modifyOrder.payment_method === 'cash' ? 'cash' : 'mercadopago',
          status: modifyOrder.status,
          customer_name: modifyOrder.customer_name,
          customer_phone: modifyOrder.customer_phone,
          total_usd: modifyOrder.total_usd,
          total_ars: modifyOrder.total_ars,
        }}
        item={{
          adults: modifyOrder.adults,
          children: modifyOrder.children,
          unit_price_adult_usd: String(modifyOrder.unit_price_adult_usd),
          unit_price_child_usd: modifyOrder.unit_price_child_usd != null ? String(modifyOrder.unit_price_child_usd) : null,
          subtotal_usd: String(modifyOrder.subtotal_usd),
          transfer_qty: modifyOrder.transfer_qty,
          transfer_hotel: modifyOrder.transfer_hotel,
          transfer_room: modifyOrder.transfer_room,
          infants: modifyOrder.infants,
          infant_transfer_usd: String(modifyOrder.infant_transfer_usd),
          transfer_mode: modifyOrder.transfer_mode,
          transfer_price_usd: modifyOrder.transfer_price_usd,
          transfer_price_usd_palermo: modifyOrder.transfer_price_usd_palermo,
          service_date: modifyOrder.service_date,
          option_id: modifyOrder.option_id,
          option_name_snapshot: modifyOrder.option_name,
        }}
        handlers={{
          reduceCash: (body) => sellerApi.reduceCash(modifyOrder.public_id, body),
          increaseCash: (body) => sellerApi.increaseCash(modifyOrder.public_id, body),
          // addMp ausente: el vendedor no genera links de MP, eso lo hace el administrador.
          ...(modifyOrder.payment_method !== 'mercadopago'
            ? { reschedule: (body) => sellerApi.reschedule(modifyOrder.public_id, body) }
            : {}),
          updateTransferHotel: (body) => sellerApi.updateTransferHotel(modifyOrder.public_id, body),
        }}
        members={members}
        unlockedMember={unlockedMembers[modifyOrder.public_id] ?? null}
        onMemberValidated={(memberId, pin) => markUnlocked(modifyOrder.public_id, memberId, pin)}
        unlockedAdminPin={unlockedAdmin[modifyOrder.public_id] ?? null}
        onAdminValidated={(pin) => markAdminUnlocked(modifyOrder.public_id, pin)}
        pinRequired={pinRequired}
        onClose={() => setModifyOrder(null)}
        onDone={() => {
          const pid = modifyOrder.public_id;
          setModifyOrder(null);
          // Invalida caches de esta orden para que se recarguen con datos frescos
          setAddonsByOrder((prev) => { const next = { ...prev }; delete next[pid]; return next; });
          setEventsByOrder((prev) => { const next = { ...prev }; delete next[pid]; return next; });
          reload().catch(() => {});
        }}
      />
    )}
    {confirmPublicId && pendingOrder && (
      <div className="fixed inset-0 z-50 overflow-y-auto bg-ink/85 backdrop-blur-sm animate-modal-backdrop">
        <BackClose onClose={() => setConfirmPublicId(null)} />
        <div className="min-h-full flex items-center justify-center p-4">
          <div className="relative w-full max-w-md rounded-2xl bg-ink-soft border border-gold/20 p-6 md:p-8 animate-modal-panel">
            <ModalClose onClose={() => setConfirmPublicId(null)} />
            <h2 className="font-display text-2xl text-cream mb-2">Confirmar cobro</h2>
            <p className="text-sm text-cream/60 mb-5">
              ¿Confirmás que recibiste el dinero del pasajero para la siguiente reserva?
            </p>
            <div className="rounded-lg border border-gold/15 bg-ink/40 p-4 space-y-1.5 mb-6 text-sm">
              <div className="flex justify-between">
                <span className="text-cream/50">Pasajero</span>
                <span className="text-cream font-medium">{pendingOrder.customer_name}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-cream/50">Servicio</span>
                <span className="text-cream/80">{pendingOrder.option_name}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-cream/50">Fecha</span>
                <span className="text-cream/80">{fmtDate(pendingOrder.service_date)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-cream/50">Sugerido</span>
                <span className="text-cream/70 font-mono">{fmtArs(jointCollect(pendingOrder)?.totalArs ?? pendingOrder.total_ars)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-cream/50">Neto a rendir</span>
                <span className="text-gold font-mono font-semibold">
                  {collectCurrency === 'USD'
                    ? fmtUsd(cashNetUsd(pendingOrder))
                    : fmtArs(cashNetArs(pendingOrder))}
                </span>
              </div>
            </div>
            <div className="mb-5">
              <p className="text-xs text-cream/50 mb-2">¿En qué moneda cobraste?</p>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setCollectCurrency('ARS')}
                  className={`flex-1 rounded-lg border px-3 py-2 text-sm font-medium transition-colors ${
                    collectCurrency === 'ARS'
                      ? 'border-gold bg-gold/10 text-gold'
                      : 'border-gold/15 text-cream/50 hover:border-gold/30'
                  }`}
                >
                  Pesos (ARS)
                </button>
                <button
                  type="button"
                  onClick={() => setCollectCurrency('USD')}
                  className={`flex-1 rounded-lg border px-3 py-2 text-sm font-medium transition-colors ${
                    collectCurrency === 'USD'
                      ? 'border-gold bg-gold/10 text-gold'
                      : 'border-gold/15 text-cream/50 hover:border-gold/30'
                  }`}
                >
                  Dólares (USD)
                </button>
              </div>
            </div>
            {!(confirmPublicId && unlockedMembers[confirmPublicId]) && (
              <MemberPinGate
                members={members}
                memberId={collectMemberId}
                memberPin={collectMemberPin}
                onMemberIdChange={setCollectMemberId}
                onPinChange={setCollectMemberPin}
                label="¿Quién de tu equipo cobró? Necesitamos el PIN para confirmar."
                pinRequired={pinRequired}
              />
            )}
            <p className="text-xs text-cream/40 mb-5">
              {jointCollect(pendingOrder) && (
                <span className="mb-2 block rounded-md border border-gold/25 bg-gold/5 px-3 py-2 text-cream/70">
                  Vas a cobrar <strong className="text-gold">la reserva y su ampliación juntas</strong> ({fmtArs(Number(pendingOrder.total_ars))} + {fmtArs(jointCollect(pendingOrder)!.addonArs)}). Los pasajeros nuevos se suman a la reserva en el mismo paso.
                </span>
              )}
              El monto que le cobrás al pasajero lo definís vos. Al confirmar, la reserva pasa a <strong className="text-cream/60">Cobrada</strong> y se envía el email de confirmación al pasajero.
            </p>
            {collectError && (
              <p role="alert" className="text-xs text-bordeaux-light mb-4">⚠ {collectError}</p>
            )}
            <div className="flex gap-3">
              <button
                type="button"
                onClick={() => { setConfirmPublicId(null); setCollectError(null); }}
                className="flex-1 rounded-lg border border-gold/20 px-4 py-2.5 text-sm text-cream/70 hover:border-gold/40 transition-colors"
                disabled={collecting === confirmPublicId}
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => handleCollect(confirmPublicId)}
                disabled={collecting === confirmPublicId || (!(confirmPublicId && unlockedMembers[confirmPublicId]) && isMemberPinMissing(members, collectMemberId, collectMemberPin, pinRequired))}
                className="btn-primary flex-1"
              >
                {collecting === confirmPublicId ? 'Procesando...' : 'Sí, cobré el dinero'}
              </button>
            </div>
          </div>
        </div>
      </div>
    )}
    {cancelConfirmOrder && (
      <div className="fixed inset-0 z-50 overflow-y-auto bg-ink/85 backdrop-blur-sm animate-modal-backdrop">
        <BackClose onClose={() => setCancelConfirmOrder(null)} />
        <div className="min-h-full flex items-center justify-center p-4">
          <div className="relative w-full max-w-md rounded-2xl bg-ink-soft border border-red-500/20 p-6 md:p-8 animate-modal-panel">
            <ModalClose onClose={() => setCancelConfirmOrder(null)} />
            <h2 className="font-display text-2xl text-cream mb-1">Cancelar reserva</h2>
            <p className="text-sm text-cream/50 mb-5">
              Esta acción no se puede deshacer. Se notificará al pasajero y al administrador.
            </p>
            <div className="rounded-lg border border-gold/15 bg-ink/40 p-4 space-y-1.5 mb-5 text-sm">
              <div className="flex justify-between">
                <span className="text-cream/50">Pasajero</span>
                <span className="text-cream font-medium">{cancelConfirmOrder.customer_name}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-cream/50">Servicio</span>
                <span className="text-cream/80">{cancelConfirmOrder.option_name}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-cream/50">Fecha</span>
                <span className="text-cream/80">{fmtDate(cancelConfirmOrder.service_date)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-cream/50">Sugerido</span>
                <span className="text-cream/70 font-mono">{fmtArs(cancelConfirmOrder.total_ars)}</span>
              </div>
            </div>
            <label className="block mb-4">
              <span className="text-xs text-cream/50 uppercase tracking-wider mb-1.5 block">
                Motivo (opcional — se incluye en el email al pasajero)
              </span>
              <textarea
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                maxLength={500}
                rows={3}
                placeholder="Ej: El pasajero no se presentó, cambio de planes, etc."
                className="w-full rounded-lg border border-gold/20 bg-ink/60 px-3 py-2.5 text-sm text-cream placeholder:text-cream/25 focus:outline-none focus:border-gold/40 resize-none"
              />
            </label>
            {!unlockedMembers[cancelConfirmOrder.public_id] && !unlockedAdmin[cancelConfirmOrder.public_id] && (
              <div>
                <MemberPinGate
                  members={members}
                  memberId={cancelMemberId}
                  memberPin={cancelMemberPin}
                  onMemberIdChange={setCancelMemberId}
                  onPinChange={setCancelMemberPin}
                  label={cancelAdminOverride
                    ? 'PIN de administrador — autorizás vos porque la persona no está disponible.'
                    : '¿Quién sos? Necesitamos tu PIN para confirmar la cancelación.'}
                  pinPlaceholder={cancelAdminOverride ? 'PIN de administrador' : undefined}
                  pinRequired={pinRequired}
                />
                {pinRequired && members.length > 0 && (
                  <button
                    type="button"
                    onClick={() => { setCancelAdminOverride((v) => !v); setCancelMemberPin(''); }}
                    className="-mt-3 mb-5 text-[10px] text-cream/40 hover:text-cream/70 transition underline underline-offset-2"
                  >
                    {cancelAdminOverride ? 'usar el PIN de la persona' : '¿la persona no está? usar PIN de administrador'}
                  </button>
                )}
              </div>
            )}
            {cancelError && (
              <p role="alert" className="text-xs text-red-400 mb-4">⚠ {cancelError}</p>
            )}
            <div className="flex gap-3">
              <button
                type="button"
                onClick={() => { setCancelConfirmOrder(null); setCancelError(null); }}
                className="flex-1 rounded-lg border border-gold/20 px-4 py-2.5 text-sm text-cream/70 hover:border-gold/40 transition-colors"
                disabled={cancelingOrder === cancelConfirmOrder.public_id}
              >
                Volver
              </button>
              <button
                type="button"
                onClick={handleCancelConfirm}
                disabled={cancelingOrder === cancelConfirmOrder.public_id || (!unlockedMembers[cancelConfirmOrder.public_id] && !unlockedAdmin[cancelConfirmOrder.public_id] && (cancelAdminOverride ? !/^\d{4,6}$/.test(cancelMemberPin) : isMemberPinMissing(members, cancelMemberId, cancelMemberPin, pinRequired)))}
                className="flex-1 rounded-lg bg-red-600/80 border border-red-500/50 px-4 py-2.5 text-sm font-semibold text-white hover:bg-red-600 transition-colors disabled:opacity-60"
              >
                {cancelingOrder === cancelConfirmOrder.public_id ? 'Cancelando...' : 'Sí, cancelar reserva'}
              </button>
            </div>
          </div>
        </div>
      </div>
    )}
    {addonPrompt && (
      <div className="fixed inset-0 z-50 overflow-y-auto bg-ink/85 backdrop-blur-sm animate-modal-backdrop">
        <BackClose onClose={() => setAddonPrompt(null)} />
        <div className="min-h-full flex items-center justify-center p-4">
          <div className="relative w-full max-w-sm rounded-2xl bg-ink-soft border border-gold/20 p-6 animate-modal-panel">
            <ModalClose onClose={() => setAddonPrompt(null)} />
            <h2 className="font-display text-xl text-cream mb-1">
              {addonPrompt.action === 'collect' ? 'Confirmar cobro de ampliación' : 'Cancelar ampliación'}
            </h2>
            <p className="text-sm text-cream/50 mb-5">
              Tu equipo está cargado — necesitamos identificar quién hace este cambio.
            </p>
            <MemberPinGate
              members={members}
              memberId={addonMemberId}
              memberPin={addonMemberPin}
              onMemberIdChange={setAddonMemberId}
              onPinChange={setAddonMemberPin}
              pinRequired={pinRequired}
            />
            {addonPromptError && (
              <p role="alert" className="text-xs text-bordeaux-light mb-4">⚠ {addonPromptError}</p>
            )}
            <div className="flex gap-3">
              <button
                type="button"
                onClick={() => { setAddonPrompt(null); setAddonPromptError(null); }}
                className="flex-1 rounded-lg border border-gold/20 px-4 py-2.5 text-sm text-cream/70 hover:border-gold/40 transition-colors"
              >
                Volver
              </button>
              <button
                type="button"
                onClick={confirmAddonAction}
                disabled={isMemberPinMissing(members, addonMemberId, addonMemberPin, pinRequired)}
                className="btn-primary flex-1"
              >
                Confirmar
              </button>
            </div>
          </div>
        </div>
      </div>
    )}
    <div className="p-4 md:p-8 max-w-6xl">
      <header className="mb-2 md:mb-3">
        <div className="flex items-center justify-between gap-3 flex-wrap mb-3">
          <div>
            <h1 className="font-display text-[1.65rem] md:text-4xl text-cream">Órdenes</h1>
                        <RotatingSubtitle
              lines={[
                "Órdenes generadas con tu alias",
                "En efectivo, confirmá el cobro apenas lo recibas: si pasan 24 h la reserva caduca y se libera el lugar",
                "También podés confirmar o cancelar desde el link del mail que te llega",
                "Con una ampliación sin cobrar no se puede volver a modificar la reserva",
                "Una venta en efectivo ya rendida no se puede modificar ni cancelar",
              ]}
            />
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <SimpleSelect className="w-36 md:w-44" options={STATUS_FILTER_OPTIONS} value={filter} onChange={setFilter} />
          <DateRangePicker className="w-56" from={dateFrom} to={dateTo}
            onChange={(from, to) => { setDateFrom(from); setDateTo(to); }} />
          {members.length > 0 && (
            <SimpleSelect className="w-44" options={memberFilterOptions} value={memberFilter} onChange={setMemberFilter} />
          )}
        </div>
      </header>

      {pinRequired && members.length > 0 && <PendingAttributionRequests onResolved={() => reload()} />}

      {hasActiveFilters && !loading && (
        <div className="mb-4 flex items-center gap-2 rounded-xl border border-gold/25 bg-gold/5 px-3 py-2 text-xs md:text-sm">
          <span className="text-gold-soft">Filtros aplicados</span>
          <span className="text-cream/40">·</span>
          <span className="text-cream/50">{visible.length} resultado{visible.length !== 1 ? 's' : ''}</span>
          <button type="button" onClick={clearFilters}
            className="ml-auto text-xs text-gold-soft hover:text-gold transition underline underline-offset-2">
            Ver todas
          </button>
        </div>
      )}

      {error && (
        <div role="alert" className="rounded-xl border border-bordeaux-light/40 bg-bordeaux-deep/20 p-3 text-sm text-cream/90 mb-4">{error}</div>
      )}

      {loading ? (
        <div className="space-y-2">
          {[...Array(5)].map((_, i) => (
            <div key={i} className="h-16 rounded-2xl bg-ink-soft/60 animate-pulse" />
          ))}
        </div>
      ) : visible.length === 0 ? (
        <div className="flex flex-col items-center gap-3 rounded-2xl border border-gold/15 bg-ink-soft/30 p-8 text-center text-cream/50 text-sm">
          <IconBox icon={ClipboardList} />
          No hay ventas{filter ? ' con ese filtro' : ''} todavía.
        </div>
      ) : (
        <>
          {/* ── MOBILE: tarjetas ── */}
          <div className="xl:hidden space-y-2">
            {visible.map((o) => {
              const isOpen = expanded === o.order_id;
              const isHighlighted = o.public_id === highlight;
              return (
                <div
                  key={o.order_id}
                  ref={isHighlighted ? highlightRowRef : null}
                  onClick={() => setExpanded(isOpen ? null : o.order_id)}
                  className={`rounded-2xl border overflow-hidden cursor-pointer select-none transition shadow-md shadow-black/20
                    ${isOpen ? 'border-gold/80 ring-1 ring-gold/50 bg-ink-soft/70' : 'border-gold/15 bg-ink-soft/30 hover:border-gold/30'}
                    ${isHighlighted ? 'ring-1 ring-gold/40' : ''}`}
                >
                  <div className="px-4 py-3 flex items-start gap-3">
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap mb-0.5">
                        <p className="text-cream text-sm font-medium leading-tight truncate">{o.product_name}</p>
                        <span className={`shrink-0 px-2 py-0.5 rounded-full text-[11px] font-medium ${derivedStatus(o).cls}`}>
                          {derivedStatus(o).label}
                        </span>
                        {topExtraBadge(o, false) === 'reduced' && (
                          <span className="shrink-0 px-2 py-0.5 rounded-full text-xs border border-sky-500/30 bg-sky-950/20 text-sky-300">↓ Reducida</span>
                        )}
                        {topExtraBadge(o, false) === 'restored' && (
                          <span className="shrink-0 px-2 py-0.5 rounded-full text-xs border border-emerald-500/30 bg-emerald-950/20 text-emerald-300">↺ Restaurada</span>
                        )}
                      </div>
                      <p className="text-xs text-cream/70 truncate">{o.customer_name}</p>
                      <p className="text-xs text-cream/50 truncate">{o.option_name}</p>
                      <div className="flex items-center gap-2 mt-1.5 text-xs text-cream/40">
                        <span>Serv. {fmtDate(o.service_date || o.created_at)}</span>
                        <span>·</span>
                        <span>{paxLabel(o.adults ?? 0, o.children ?? 0, o.infants ?? 0)}</span>
                        {o.payment_method === 'cash' && <span className="text-cream/30">· Efectivo</span>}
                        {members.length > 0 && o.seller_member_name && <span className="text-gold-soft/70">· {o.seller_member_name}</span>}
                      </div>
                      <p className="text-[10px] text-cream/30 mt-0.5">Ord. {fmtDateTime(o.created_at)}</p>
                    </div>
                    <div className="shrink-0 text-right">
                      {o.payment_method === 'cash' ? (
                        (o.status === 'paid' || o.status === 'pending') && (
                          <>
                            <p className="text-cream font-mono text-sm">{netDisplay(o)}</p>
                            <p className="text-[10px] text-cream/40 -mt-0.5">neto a rendir</p>
                          </>
                        )
                      ) : (
                        <>
                          <p className="text-cream font-mono text-sm">{fmtArs(o.total_ars)}</p>
                          {(o.status === 'paid' || o.status === 'pending') && (
                            <p className="text-gold font-mono text-xs" title="Tu ganancia">{fmtArs(effectiveCommissionArs(o))}</p>
                          )}
                        </>
                      )}
                      <ChevronRight aria-hidden className={`ml-auto mt-1 h-4 w-4 text-gold/60 transition-transform duration-200 ${isOpen ? 'rotate-90' : ''}`} strokeWidth={2} />
                    </div>
                  </div>

                  {isOpen && (
                    <Collapse className="border-t border-gold/10 px-4 py-3 bg-ink-soft/20 space-y-1.5">
                      <p className="text-[10px] md:text-xs uppercase tracking-wider text-gold-soft mb-2">Detalle</p>
                      <OrderMemberGate
                        members={members}
                        unlocked={unlockedMembers[o.public_id] ?? null}
                        onUnlock={(memberId, pin) => markUnlocked(o.public_id, memberId, pin)}
                        onRelock={() => relock(o.public_id)}
                        adminUnlocked={unlockedAdmin[o.public_id] ?? null}
                        onAdminUnlock={(pin) => markAdminUnlocked(o.public_id, pin)}
                        onAdminRelock={() => relockAdmin(o.public_id)}
                        pinRequired={pinRequired}
                      />
                      <DetailRow label="Pasajero">{o.customer_name}</DetailRow>
                      <DetailRow label="Email">{o.customer_email}</DetailRow>
                      {o.customer_phone && <DetailRow label="Teléfono">{o.customer_phone}</DetailRow>}
                      {o.customer_nationality && <DetailRow label="Nac.">{o.customer_nationality}</DetailRow>}
                      <DetailRow label="Fecha servicio">{fmtDate(o.service_date)}</DetailRow>
                      {(() => {
                        const pd = paxDetail(o, eventsByOrder[o.public_id]);
                        return (
                          <>
                            <DetailRow label="Pasajeros">{pd.current}</DetailRow>
                            {pd.original && <DetailRow label="Antes"><span className="text-cream/50">{pd.original}</span></DetailRow>}
                            {pd.added && <DetailRow label="Sumados"><span className="text-gold text-xs">{pd.added}</span></DetailRow>}
                          </>
                        );
                      })()}
                      {o.transfer_qty > 0 && (
                        <DetailRow label="Traslado">
                          {o.transfer_hotel
                            ? <>{o.transfer_hotel}{o.transfer_room ? ` · Hab. ${o.transfer_room}` : ''}</>
                            : <span className="text-amber-400">Sin hotel indicado</span>}
                        </DetailRow>
                      )}
                      <DetailRow label="Pago">{paymentLabel(o.payment_method)}</DetailRow>
                      <AttributionPicker publicId={o.public_id} currentName={o.seller_member_name} members={members} paymentMethod={o.payment_method}
                        unlockedMember={unlockedMembers[o.public_id] ?? null}
                        onMemberValidated={(memberId, pin) => markUnlocked(o.public_id, memberId, pin)}
                        unlockedAdminPin={unlockedAdmin[o.public_id] ?? null}
                        onAdminValidated={(pin) => markAdminUnlocked(o.public_id, pin)}
                        onSaved={() => reload()}
                        pendingRequestMemberName={o.pending_attribution_member_name}
                        onClaimed={() => reload()}
                        pinRequired={pinRequired} />
                      {o.payment_method !== 'cash' && (
                        <>
                          <DetailRow label="Total"><span className="text-cream font-mono">{fmtArs(o.total_ars)}</span></DetailRow>
                          {(o.status === 'paid' || o.status === 'pending') && (
                            <DetailRow label={o.status === 'paid' ? 'Tu ganancia' : 'Tu ganancia (estimada)'}>
                              <span className="text-gold font-mono">{fmtArs(effectiveCommissionArs(o))}</span>
                            </DetailRow>
                          )}
                        </>
                      )}
                      {o.payment_method === 'cash' ? (
                        <>
                          {(o.status === 'paid' || o.status === 'pending') && (
                            <DetailRow label="Neto a rendir"><span className="text-cream font-mono">{netDisplay(o)}</span></DetailRow>
                          )}
                          <DetailRow label="Neto rendido">
                            {o.net_settled_at
                              ? <span className="text-emerald-400">✓ {fmtDate(o.net_settled_at)}</span>
                              : o.status === 'paid'
                                ? <span className="text-amber-400">Pendiente</span>
                                : <span className="text-cream/30">—</span>}
                          </DetailRow>
                        </>
                      ) : (
                        <DetailRow label="Te liquidamos">
                          {o.paid_to_seller_at
                            ? <span className="text-emerald-400">✓ {fmtDate(o.paid_to_seller_at)}</span>
                            : o.status === 'paid'
                              ? <span className="text-amber-400">Pendiente</span>
                              : <span className="text-cream/30">—</span>}
                        </DetailRow>
                      )}
                      {o.status === 'pending' && o.payment_method !== 'cash' && (
                        <div className="mt-3 pt-3 border-t border-gold/10">
                          <p className="text-[10px] text-cream/40">
                            Le enviamos el link de pago al pasajero por email. Si no lo recibió, decile que nos escriba por WhatsApp.
                          </p>
                        </div>
                      )}
                      {o.payment_method === 'cash' && o.status === 'pending' && (
                        <div className="mt-3 pt-3 border-t border-gold/10">
                          {collectButton(o, false)}
                        </div>
                      )}
                      {o.payment_method !== 'cash' && (o.status === 'pending' || o.status === 'paid') && (
                        <p className="mt-3 pt-3 border-t border-gold/10 text-[10px] text-cream/40">
                          Esta reserva es online (tarjeta o PIX): cualquier cambio o cancelación lo gestiona el administrador. El cliente puede contactarnos directamente.
                        </p>
                      )}
                      {o.payment_method === 'cash' && o.net_settled_at && (o.status === 'pending' || o.status === 'paid') && (
                        <p className="mt-3 pt-3 border-t border-gold/10 text-[10px] text-cream/40">
                          Esta reserva ya fue rendida al operador: no se puede modificar ni cancelar.
                        </p>
                      )}
                      {o.payment_method === 'cash' && !o.net_settled_at && (o.status === 'pending' || o.status === 'paid') && (() => {
                        const passed = showPassed(o.service_date);
                        const modBlocked = passed || isWindowBlocked(modifyWindow, o.service_date);
                        const cancelBlocked = passed || isWindowBlocked(cancelWindow, o.service_date);
                        return (
                          <OrderChangeActions
                            modDisabled={modBlocked}
                            cancelDisabled={cancelBlocked || cancelingOrder === o.public_id}
                            canceling={cancelingOrder === o.public_id}
                            modBlockedMsg={modBlocked ? (passed ? SHOW_PASSED_MSG : windowBlockMsg(modifyWindow)) : null}
                            cancelBlockedMsg={cancelBlocked ? (passed ? SHOW_PASSED_MSG : windowBlockMsg(cancelWindow)) : null}
                            onModify={() => setModifyOrder(o)}
                            onCancel={() => handleCancelOrder(o)}
                          />
                        );
                      })()}
                      {canArchiveManually(o) && (
                        <div className="mt-3 pt-3 border-t border-gold/10">
                          <button
                            type="button"
                            onClick={(e) => { e.stopPropagation(); handleArchiveOrder(o.public_id); }}
                            disabled={archivingOrder === o.public_id}
                            className="btn-success w-full"
                          >
                            {archiveButtonLabel(o, archivingOrder === o.public_id)}
                          </button>
                        </div>
                      )}
                      {renderAddons(o)}
                      {eventsByOrder[o.public_id] && (
                        <div className="mt-3 pt-3 border-t border-gold/10">
                          <p className="text-[10px] md:text-xs uppercase tracking-wider text-gold-soft mb-2">Histórico</p>
                          <OrderHistory events={eventsByOrder[o.public_id]} />
                        </div>
                      )}
                    </Collapse>
                  )}
                </div>
              );
            })}
          </div>

          {/* ── DESKTOP: tabla ── */}
          <div className="hidden xl:block rounded-2xl border border-gold/15 overflow-hidden bg-ink-soft/20 shadow-lg shadow-black/20">
            {/* Anchos automáticos (07/12): las columnas cortas (fecha, pasajeros, estado, importes) toman lo
                justo sin partirse y el resto del ancho se reparte entre Cliente y Show (max-w-0 + truncate).
                Con porcentajes fijos la fecha se partía en tres renglones y "—" ocupaba columnas enteras. */}
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-gold/15 bg-ink-soft/50 text-cream/55 text-[10px] font-medium uppercase tracking-wider">
                  <th className="text-left px-3 py-2 whitespace-nowrap">Fecha servicio</th>
                  <th className="text-left px-3 py-2">Cliente</th>
                  <th className="text-left px-3 py-2">Show / Opción</th>
                  <th className="text-left px-3 py-2 whitespace-nowrap">Pasajeros</th>
                  <th className="text-left px-3 py-2">Estado</th>
                  {members.length > 0 && <th className="text-left px-3 py-2">Asignado</th>}
                  <th className="text-right px-3 py-2">Venta</th>
                  <th className="text-right px-3 py-2 whitespace-nowrap">Incentivo / Neto</th>
                  <th className="text-center px-3 py-2">Liquidado</th>
                  <th className="w-8 px-2 py-2" />
                </tr>
              </thead>
              <tbody>
                {visible.map((o) => {
                  const isOpen = expanded === o.order_id;
                  const isHighlighted = o.public_id === highlight;
                  return (
                    <>
                      <tr
                        key={o.order_id}
                        ref={isHighlighted ? highlightRowRef : null}
                        onClick={() => setExpanded(isOpen ? null : o.order_id)}
                        className={`border-b border-gold/5 cursor-pointer select-none transition ${isOpen ? 'shadow-[inset_3px_0_0_0_rgba(200,168,90,0.95),inset_0_0_0_1px_rgba(200,168,90,0.4)] bg-gold/10' : 'hover:bg-ink-soft/30'} ${isHighlighted ? 'ring-1 ring-inset ring-gold/40' : ''}`}
                      >
                        <td className="px-3 py-2 whitespace-nowrap">
                          <p className="text-cream/80 text-[11px]">{fmtDate(o.service_date || o.created_at)}</p>
                          <p className="text-[10px] text-cream/35 mt-0.5" title="Fecha de carga">{fmtShortDateTime(o.created_at)}</p>
                        </td>
                        <td className="px-3 py-2 max-w-0 w-[26%]">
                          <p className="text-cream text-[11px] truncate" title={o.customer_name}>{o.customer_name}</p>
                          <p className="text-[10px] text-cream/40 truncate" title={o.customer_email}>{o.customer_email}</p>
                        </td>
                        <td className="px-3 py-2 max-w-0 w-[22%]">
                          <p className="text-cream text-[11px] truncate" title={o.product_name}>{o.product_name}</p>
                          <p className="text-[10px] text-cream/50 truncate" title={o.option_name}>{o.option_name}</p>
                        </td>
                        <td className="px-3 py-2 text-cream/70 text-[11px] whitespace-nowrap">{paxLabel(o.adults ?? 0, o.children ?? 0, o.infants ?? 0)}</td>
                        <td className="px-3 py-2">
                          <div className="flex items-center gap-1 whitespace-nowrap">
                            <span className={`px-2 py-0.5 rounded-full text-[10px] font-medium whitespace-nowrap ${derivedStatus(o).cls}`}>
                              {derivedStatus(o).label}
                            </span>
                            {topExtraBadge(o, true) === 'manual' && (
                              <span className="px-1.5 py-0.5 rounded-full text-[10px] border border-gold/30 bg-gold/5 text-gold-soft">Manual</span>
                            )}
                            {topExtraBadge(o, true) === 'cash' && (
                              <span className="px-1.5 py-0.5 rounded-full text-[10px] border border-cream/15 bg-cream/5 text-cream/40">Efectivo</span>
                            )}
                            {topExtraBadge(o, true) === 'reduced' && (
                              <span className="px-1.5 py-0.5 rounded-full text-[10px] border border-sky-500/30 bg-sky-950/20 text-sky-300">↓ Reducida</span>
                            )}
                            {topExtraBadge(o, true) === 'restored' && (
                              <span className="px-1.5 py-0.5 rounded-full text-[10px] border border-emerald-500/30 bg-emerald-950/20 text-emerald-300">↺ Restaurada</span>
                            )}
                          </div>
                        </td>
                        {members.length > 0 && (
                          <td className="px-3 py-2 text-[11px] text-cream/60 max-w-[110px] truncate whitespace-nowrap">
                            {o.seller_member_name ?? <span className="text-cream/25">—</span>}
                          </td>
                        )}
                        <td className="px-3 py-2 text-right font-mono text-[11px] whitespace-nowrap">
                          {o.payment_method === 'cash'
                            ? <span className="text-cream/30">—</span>
                            : <span className="text-cream">{fmtArs(o.total_ars)}</span>}
                        </td>
                        <td className="px-3 py-2 text-right font-mono text-[11px] whitespace-nowrap">
                          {(o.status === 'paid' || o.status === 'pending')
                            ? (o.payment_method === 'cash'
                                ? <span className="text-cream/80">{netDisplay(o)}</span>
                                : <span className="text-gold">{fmtArs(effectiveCommissionArs(o))}</span>)
                            : <span className="text-cream/30">—</span>}
                        </td>
                        <td className="px-3 py-2 text-center text-[11px] whitespace-nowrap">
                          {(o.payment_method === 'cash' ? o.net_settled_at : o.paid_to_seller_at)
                            ? <span className="text-emerald-400">✓</span>
                            : o.status === 'paid'
                              ? <span className="text-amber-400">Pdte.</span>
                              : <span className="text-cream/30">—</span>}
                        </td>
                        <td className="px-2 py-2 text-right">
                          <ChevronRight aria-hidden className={`h-4 w-4 text-gold/60 transition-transform ${isOpen ? 'rotate-90' : ''}`} strokeWidth={2} />
                        </td>
                      </tr>

                      {isOpen && (
                        <tr key={`${o.order_id}-detail`} className="border-b border-gold/10 bg-ink-soft/20 shadow-[inset_3px_0_0_0_rgba(200,168,90,0.95)]">
                          <td colSpan={members.length > 0 ? 10 : 9} className="px-5 py-4">
                          <Collapse>
                            <OrderMemberGate
                              members={members}
                              unlocked={unlockedMembers[o.public_id] ?? null}
                              onUnlock={(memberId, pin) => markUnlocked(o.public_id, memberId, pin)}
                              onRelock={() => relock(o.public_id)}
                              adminUnlocked={unlockedAdmin[o.public_id] ?? null}
                              onAdminUnlock={(pin) => markAdminUnlocked(o.public_id, pin)}
                              onAdminRelock={() => relockAdmin(o.public_id)}
                              pinRequired={pinRequired}
                            />
                            <div className="grid sm:grid-cols-3 gap-4">
                              <div className="space-y-1.5">
                                <p className="text-[10px] md:text-xs uppercase tracking-wider text-gold-soft mb-2">Pasajero</p>
                                <DetailRow label="Nombre">{o.customer_name}</DetailRow>
                                <DetailRow label="Email">{o.customer_email}</DetailRow>
                                {o.customer_phone && <DetailRow label="Teléfono">{o.customer_phone}</DetailRow>}
                                {o.customer_nationality && <DetailRow label="Nacionalidad">{o.customer_nationality}</DetailRow>}
                              </div>
                              <div className="space-y-1.5">
                                <p className="text-[10px] md:text-xs uppercase tracking-wider text-gold-soft mb-2">Reserva</p>
                                <DetailRow label="Show">{o.product_name}</DetailRow>
                                <DetailRow label="Opción">{o.option_name}</DetailRow>
                                <DetailRow label="Fecha">{fmtDate(o.service_date)}</DetailRow>
                                {(() => {
                                  const pd = paxDetail(o, eventsByOrder[o.public_id]);
                                  return (
                                    <>
                                      <DetailRow label="Pasajeros">{pd.current}</DetailRow>
                                      {pd.original && <DetailRow label="Antes"><span className="text-cream/50">{pd.original}</span></DetailRow>}
                                      {pd.added && <DetailRow label="Sumados"><span className="text-gold text-xs">{pd.added}</span></DetailRow>}
                                    </>
                                  );
                                })()}
                                {o.transfer_qty > 0 && (
                                  <DetailRow label="Traslado">
                                    {o.transfer_hotel
                                      ? <>{o.transfer_hotel}{o.transfer_room ? ` · Hab. ${o.transfer_room}` : ''}</>
                                      : <span className="text-amber-400">Sin hotel indicado</span>}
                                  </DetailRow>
                                )}
                                <DetailRow label="Compra">{fmtDateTime(o.created_at)}</DetailRow>
                              </div>
                              <div className="space-y-1.5">
                                <p className="text-[10px] md:text-xs uppercase tracking-wider text-gold-soft mb-2">Pago y liquidación</p>
                                <DetailRow label="Medio">{paymentLabel(o.payment_method)}</DetailRow>
                                <AttributionPicker publicId={o.public_id} currentName={o.seller_member_name} members={members} paymentMethod={o.payment_method}
                        unlockedMember={unlockedMembers[o.public_id] ?? null}
                        onMemberValidated={(memberId, pin) => markUnlocked(o.public_id, memberId, pin)}
                        unlockedAdminPin={unlockedAdmin[o.public_id] ?? null}
                        onAdminValidated={(pin) => markAdminUnlocked(o.public_id, pin)}
                        onSaved={() => reload()}
                        pendingRequestMemberName={o.pending_attribution_member_name}
                        onClaimed={() => reload()}
                        pinRequired={pinRequired} />
                                {o.payment_method !== 'cash' && (
                                  <>
                                    <DetailRow label="Total"><span className="text-cream font-mono">{fmtArs(o.total_ars)}</span></DetailRow>
                                    {(o.status === 'paid' || o.status === 'pending') && (
                                      <DetailRow label={o.status === 'paid' ? 'Tu ganancia' : 'Tu ganancia (estimada)'}>
                                        <span className="text-gold font-mono">{fmtArs(effectiveCommissionArs(o))}</span>
                                      </DetailRow>
                                    )}
                                  </>
                                )}
                                {o.payment_method === 'cash' ? (
                                  <>
                                    {(o.status === 'paid' || o.status === 'pending') && (
                                      <DetailRow label="Neto a rendir"><span className="text-cream font-mono">{netDisplay(o)}</span></DetailRow>
                                    )}
                                    <DetailRow label="Neto rendido">
                                      {o.net_settled_at
                                        ? <span className="text-emerald-400">✓ {fmtDate(o.net_settled_at)}</span>
                                        : o.status === 'paid'
                                          ? <span className="text-amber-400">Pendiente</span>
                                          : <span className="text-cream/30">—</span>}
                                    </DetailRow>
                                  </>
                                ) : (
                                  <DetailRow label="Te liquidamos">
                                    {o.paid_to_seller_at
                                      ? <span className="text-emerald-400">✓ {fmtDate(o.paid_to_seller_at)}</span>
                                      : o.status === 'paid'
                                        ? <span className="text-amber-400">Pendiente</span>
                                        : <span className="text-cream/30">—</span>}
                                  </DetailRow>
                                )}
                                <DetailRow label="N° de reserva"><span className="font-mono font-semibold text-gold-soft">{numeroReserva(o.order_number, o.public_id)}</span></DetailRow>
                              </div>
                            </div>
                            {o.status === 'pending' && o.payment_method !== 'cash' && (
                              <div className="mt-4 pt-4 border-t border-gold/10 max-w-md">
                                <p className="text-xs text-cream/40">
                                  Le enviamos el link de pago al pasajero por email. Si no lo recibió, decile que nos escriba por WhatsApp.
                                </p>
                              </div>
                            )}
                            {o.payment_method === 'cash' && o.status === 'pending' && (
                              <div className="mt-4 pt-4 border-t border-gold/10">
                                {collectButton(o, true)}
                              </div>
                            )}
                            {o.payment_method !== 'cash' && (o.status === 'pending' || o.status === 'paid') && (
                              <p className="mt-4 pt-4 border-t border-gold/10 text-xs text-cream/40">
                                Esta reserva es online (tarjeta o PIX): cualquier cambio o cancelación lo gestiona el administrador. El cliente puede contactarnos directamente.
                              </p>
                            )}
                            {o.payment_method === 'cash' && o.net_settled_at && (o.status === 'pending' || o.status === 'paid') && (
                              <p className="mt-4 pt-4 border-t border-gold/10 text-xs text-cream/40">
                                Esta reserva ya fue rendida al operador: no se puede modificar ni cancelar.
                              </p>
                            )}
                            {o.payment_method === 'cash' && !o.net_settled_at && (o.status === 'pending' || o.status === 'paid') && (() => {
                        const passed = showPassed(o.service_date);
                        const modBlocked = passed || isWindowBlocked(modifyWindow, o.service_date);
                        const cancelBlocked = passed || isWindowBlocked(cancelWindow, o.service_date);
                        return (
                          <div className="max-w-md">
                            <OrderChangeActions
                            modDisabled={modBlocked}
                            cancelDisabled={cancelBlocked || cancelingOrder === o.public_id}
                            canceling={cancelingOrder === o.public_id}
                            modBlockedMsg={modBlocked ? (passed ? SHOW_PASSED_MSG : windowBlockMsg(modifyWindow)) : null}
                            cancelBlockedMsg={cancelBlocked ? (passed ? SHOW_PASSED_MSG : windowBlockMsg(cancelWindow)) : null}
                            onModify={() => setModifyOrder(o)}
                            onCancel={() => handleCancelOrder(o)}
                          />
                          </div>
                        );
                      })()}
                      {canArchiveManually(o) && (
                              <div className="mt-4 pt-4 border-t border-gold/10 max-w-md">
                                <button
                                  type="button"
                                  onClick={(e) => { e.stopPropagation(); handleArchiveOrder(o.public_id); }}
                                  disabled={archivingOrder === o.public_id}
                                  className="btn-success w-full"
                                >
                                  {archiveButtonLabel(o, archivingOrder === o.public_id)}
                                </button>
                              </div>
                            )}
                            <div className="max-w-md">{renderAddons(o)}</div>
                            {eventsByOrder[o.public_id] && (
                              <div className="mt-4 pt-4 border-t border-gold/10 max-w-md">
                                <p className="text-[10px] md:text-xs uppercase tracking-wider text-gold-soft mb-2">Histórico de la orden</p>
                                <OrderHistory events={eventsByOrder[o.public_id]} />
                              </div>
                            )}
                          </Collapse>
                          </td>
                        </tr>
                      )}
                    </>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}

      {!loading && visible.length > 0 && (
        <p className="mt-3 text-xs text-cream/30 text-right">
          {visible.length} resultado{visible.length !== 1 ? 's' : ''} · Tocá para ver el detalle
        </p>
      )}
    </div>
    </>
  );
}
