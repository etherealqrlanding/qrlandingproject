import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { adminApi, type AdminOrderListItem, type AdminSeller, type AdminSellerMember } from '../../lib/adminApi';
import type { OrderEvent } from '../../lib/orderEvents';
import { NEW_ORDER_PAID_EVENT } from '../../components/admin/AdminLayout';
import AdminBookingModal from '../../components/admin/AdminBookingModal';
import SellerFilterSelect from '../../components/admin/SellerFilterSelect';
import DateRangePicker from '../../components/DateRangePicker';
import SimpleSelect from '../../components/SimpleSelect';
import Checkbox from '../../components/Checkbox';
import DetailRow from '../../components/DetailRow';
import ExpandToggle from '../../components/ExpandToggle';
import Collapse from '../../components/Collapse';
import { paymentLabel } from '../../lib/paymentLabels';
import { cashNetArs, cashNetUsd } from '../../lib/cashNet';
import BackClose from '../../components/BackClose';
import { fechaCorta } from '../../lib/formato';
import { Archive, Banknote, CheckCheck, Clock, CreditCard, Plus, QrCode, SlidersHorizontal, X } from 'lucide-react';
import { numeroReserva } from '../../lib/formato';
import { toast } from '../../lib/toast';
import { useAdminAuth } from '../../hooks/useAdminAuth';
import ConfirmDialog from '../../components/ConfirmDialog';
import { confirmDialog } from '../../lib/dialogs';



const PAGE_SIZE = 10;
const SKELETON_KEYS = ['sk-a', 'sk-b', 'sk-c', 'sk-d', 'sk-e'];

const EMPTY_FILTERS = { status: '', ref: '', member_id: '', from: '', to: '' };
const FILTERS_STORAGE_KEY = 'admin_orders_filters';

// Persistidos en localStorage para que sobrevivan navegar a un detalle y volver, o
// cerrar y volver a abrir la pestaña -- evita tener que re-armar el mismo filtro
// (ej. un recomendador + rango de fechas puntual) cada vez que se entra a la pantalla.
function loadStoredFilters(): typeof EMPTY_FILTERS {
  try {
    const raw = localStorage.getItem(FILTERS_STORAGE_KEY);
    if (!raw) return EMPTY_FILTERS;
    const parsed = JSON.parse(raw);
    return { ...EMPTY_FILTERS, ...parsed };
  } catch {
    return EMPTY_FILTERS;
  }
}

const STATUS_OPTIONS = [
  { value: '', label: 'Todos los estados' },
  { value: 'paid', label: 'Pagada' },
  { value: 'pending', label: 'Pendiente' },
  { value: 'failed', label: 'Fallida' },
  { value: 'cancelled', label: 'Cancelada' },
  { value: 'expired', label: 'Caducada' },
  { value: 'refunded', label: 'Reintegrada' },
];

function fmtShortDate(iso: string) {
  return new Date(iso).toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: '2-digit' });
}
function fmtTime(iso: string) {
  return new Date(iso).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' });
}
function fmtShortDateTime(iso: string) {
  return new Date(iso).toLocaleString('es-AR', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' });
}
function fmtServiceDate(iso: string) {
  return new Date(iso + 'T00:00:00').toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

// "Total" de la tabla: Mercado Pago SIEMPRE cobra en pesos (no hay forma de que un
// pago por MP en Argentina sea en dólares), así que se muestra en ARS — mostrarlo en
// USD era solo la referencia interna, no lo que realmente se movió. Para efectivo no
// cobramos nada directamente — lo que importa es el NETO que el vendedor nos tiene
// que rendir, en la moneda en la que lo cobró (dólares si ya se cobró en dólares, pesos
// en cualquier otro caso). Mismo criterio que ya usa el detalle de la orden y el portal
// del vendedor.
function orderTotalDisplay(o: AdminOrderListItem): string {
  if (o.payment_method !== 'cash') return `ARS ${Math.round(o.total_ars).toLocaleString('es-AR')}`;
  if (o.cash_collected_currency === 'USD') {
    return `USD ${cashNetUsd(o).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }
  return `ARS ${cashNetArs(o).toLocaleString('es-AR')}`;
}

// Detalle inline de la orden — solo lectura. Las acciones (reintegrar, modificar,
// confirmar cobro, etc.) siguen viviendo únicamente en el detalle completo ("Ver →");
// esto es para monitorear sin salir del listado.

function paxLabel(adults: number, children: number, infants = 0) {
  const parts = [`${adults} adulto${adults !== 1 ? 's' : ''}`];
  if (children > 0) parts.push(`${children} menor${children !== 1 ? 'es' : ''}`);
  if (infants > 0) parts.push(`${infants} infante${infants !== 1 ? 's' : ''}`);
  return parts.join(' · ');
}

// Deriva original/actual/sumados a partir de los eventos de la orden (mismo criterio
// que usa el portal del vendedor) -- solo cuenta los eventos que representan el
// cambio YA aplicado (no el de "registrado, pendiente de cobro", que loguea el mismo
// extra_adults/extra_children y duplicaría el total si se sumaran los dos).
function paxDetail(o: AdminOrderListItem, events?: OrderEvent[]) {
  const current = paxLabel(o.adults ?? 0, o.children ?? 0, o.infants ?? 0);
  if (!events || (!o.was_reduced && !o.has_paid_addon)) return { current, original: null, added: null };
  const modEvent = [...events].reverse().find(
    (e) => e.event_type === 'order_modified' && e.payload?.orig_adults != null,
  );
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

function OrderExtraDetails({ o, events, twoColumns }: Readonly<{ o: AdminOrderListItem; events?: OrderEvent[]; twoColumns?: boolean }>) {
  const pd = paxDetail(o, events);
  return (
    <div className={twoColumns ? 'grid sm:grid-cols-2 gap-x-8 gap-y-1.5' : 'space-y-1.5'}>
      {o.customer_phone && <DetailRow label="Teléfono">{o.customer_phone}</DetailRow>}
      {o.customer_nationality && <DetailRow label="Nacionalidad">{o.customer_nationality}</DetailRow>}
      {(o.adults != null) && <DetailRow label="Pasajeros">{pd.current}</DetailRow>}
      {pd.original && <DetailRow label="Antes"><span className="text-cream/50">{pd.original}</span></DetailRow>}
      {pd.added && <DetailRow label="Sumados"><span className="text-gold text-xs">{pd.added}</span></DetailRow>}
      {(o.transfer_qty ?? 0) > 0 && (
        <DetailRow label="Traslado">
          {o.transfer_hotel
            ? <>{o.transfer_hotel}{o.transfer_room ? ` · Hab. ${o.transfer_room}` : ''}</>
            : <span className="text-amber-400">Sin hotel indicado</span>}
        </DetailRow>
      )}
      {o.seller_member_name && <DetailRow label="Atendido por">{o.seller_member_name}</DetailRow>}
      <DetailRow label="Medio de pago">{paymentLabel(o.payment_method)}</DetailRow>
      {o.payment_method !== 'cash' && o.mp_payment_status && (
        <DetailRow label="Estado MP">{o.mp_payment_status}</DetailRow>
      )}
      {o.payment_method !== 'cash' && o.mp_payment_id && (
        <DetailRow label="Payment ID"><span className="font-mono">{o.mp_payment_id}</span></DetailRow>
      )}
      <DetailRow label="Creada">{fmtShortDateTime(o.created_at)}</DetailRow>
      {o.paid_at && <DetailRow label="Pagada">{fmtShortDateTime(o.paid_at)}</DetailRow>}
      <DetailRow label="N° de reserva"><span className="font-mono font-semibold text-gold-soft">{numeroReserva(o.order_number, o.public_id)}</span></DetailRow>
    </div>
  );
}

// Solo aplica a efectivo ya cobrado -- antes de eso (pending) todavía no hay nada
// que rendir. Es lo que el vendedor le tiene que devolver al operador, así que el
// admin necesita verlo de un vistazo en la tabla, no recién al desplegar la fila.
// ── Tabla de escritorio: estado en dos renglones fijos ─────────────────────────
// (07/12, pedido de Agus) Antes iban hasta 4 pastillas (estado, efectivo, rendición, "Nueva") que se
// partían en varias líneas y hacían crecer la fila. Ahora todas las filas tienen dos renglones: la
// pastilla del estado (misma altura siempre) y debajo una línea chica con el medio de pago y, en
// efectivo, la rendición. "Nueva" pasa a ser un punto dorado junto al cliente.
const STATUS_STYLE: Record<string, { label: string; pill: string; dot: string }> = {
  paid: { label: 'Pagada', pill: 'text-emerald-300 border-emerald-400/30 bg-emerald-400/10', dot: 'bg-emerald-400' },
  pending: { label: 'Pendiente', pill: 'text-amber-300 border-amber-400/30 bg-amber-400/10', dot: 'bg-amber-400' },
  failed: { label: 'Fallida', pill: 'text-bordeaux-light border-bordeaux-light/35 bg-bordeaux-light/10', dot: 'bg-bordeaux-light' },
  cancelled: { label: 'Cancelada', pill: 'text-cream/55 border-cream/15 bg-cream/[0.04]', dot: 'bg-cream/40' },
  expired: { label: 'Caducada', pill: 'text-cream/50 border-cream/15 bg-cream/[0.04]', dot: 'bg-cream/30' },
  refunded: { label: 'Reintegrada', pill: 'text-sky-300 border-sky-400/30 bg-sky-400/10', dot: 'bg-sky-400' },
};

function StatusPill({ status }: Readonly<{ status: string }>) {
  const st = STATUS_STYLE[status] ?? { label: status, pill: 'text-cream/60 border-cream/20', dot: 'bg-cream/40' };
  return (
    <span className={`inline-flex h-6 items-center gap-1.5 rounded-full border px-2.5 text-[11px] font-medium whitespace-nowrap ${st.pill}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${st.dot}`} aria-hidden />{st.label}
    </span>
  );
}

function NewDot() {
  return (
    <span className="relative flex h-2 w-2 shrink-0" title="Nueva: todavía no la abriste">
      <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-gold/60" aria-hidden />
      <span className="relative inline-flex h-2 w-2 rounded-full bg-gold" />
      <span className="sr-only">Nueva</span>
    </span>
  );
}

function PaymentMeta({ o }: Readonly<{ o: AdminOrderListItem }>) {
  const medio = o.payment_method === 'cash'
    ? <span className="inline-flex items-center gap-1 text-gold-soft/90"><Banknote className="h-3 w-3" strokeWidth={2} aria-hidden />Efectivo{o.cash_collected_currency ? ` ${o.cash_collected_currency}` : ''}</span>
    : o.payment_method === 'pix'
      ? <span className="inline-flex items-center gap-1 text-[#5fd3c6]"><QrCode className="h-3 w-3" strokeWidth={2} aria-hidden />PIX</span>
      : <span className="inline-flex items-center gap-1 text-cream/50"><CreditCard className="h-3 w-3" strokeWidth={2} aria-hidden />Tarjeta</span>;
  const rendicion = o.payment_method === 'cash' && o.status === 'paid'
    ? (o.net_settled_at
        ? <span className="inline-flex items-center gap-1 text-emerald-300/90"><CheckCheck className="h-3 w-3" strokeWidth={2} aria-hidden />Rendido</span>
        : <span className="inline-flex items-center gap-1 text-amber-300/90"><Clock className="h-3 w-3" strokeWidth={2} aria-hidden />Sin rendir</span>)
    : null;
  return (
    <p className="mt-1 flex items-center gap-2 text-[10px] whitespace-nowrap">
      {medio}
      {rendicion && <span className="text-cream/20" aria-hidden>·</span>}
      {rendicion}
    </p>
  );
}

// ── Mobile card ───────────────────────────────────────────────────────────────
function OrderCard({ o, selected, onToggle, highlighted, expanded, onToggleExpand, events }: Readonly<{
  o: AdminOrderListItem; selected: boolean; onToggle: () => void; highlighted?: boolean;
  expanded: boolean; onToggleExpand: () => void; events?: OrderEvent[];
}>) {
  return (
    <div
      id={`order-row-mobile-${o.public_id}`}
      className={`rounded-2xl border transition overflow-hidden shadow-md shadow-black/20 ${highlighted ? 'ring-2 ring-inset ring-gold/60 border-gold/60' : selected ? 'border-gold/50 bg-gold/5' : 'border-gold/15 bg-ink-soft/40 hover:bg-ink-soft/60'}`}
    >
      {/* Mismo diseño que la tabla (07/12): pastilla de estado de altura fija + línea de medio y
          rendición, y "Nueva" como punto dorado junto al cliente. Ya no se parten etiquetas. */}
      <div className="px-4 pt-3 pb-2 flex items-start justify-between gap-3">
        <div className="flex items-start gap-2.5 min-w-0">
          <span className="pt-0.5">
            <Checkbox
              checked={selected}
              onChange={onToggle}
              aria-label={`Seleccionar orden de ${o.customer_name}`}
            />
          </span>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <StatusPill status={o.status} />
              <span className="text-[10px] text-cream/40 tabular-nums whitespace-nowrap">{fmtShortDateTime(o.created_at)}</span>
            </div>
            <PaymentMeta o={o} />
          </div>
        </div>
        <p className="text-gold font-mono font-medium text-sm whitespace-nowrap shrink-0 pt-0.5">{orderTotalDisplay(o)}</p>
      </div>

      <div className="px-4 pb-3 border-b border-gold/10">
        <p className="flex items-center gap-1.5 min-w-0">
          {!o.admin_viewed_at && <NewDot />}
          <Link to={`/admin/orders/${o.public_id}`} className={`truncate hover:text-gold text-sm ${o.admin_viewed_at ? 'text-cream font-medium' : 'text-cream font-semibold'}`}>
            {o.customer_name}
          </Link>
        </p>
        <p className="text-xs text-cream/40 truncate">{o.customer_email}</p>
      </div>

      <div className="px-4 py-3 space-y-2">
        {(o.product_name || o.option_name) && (
          <div>
            <p className="text-xs text-cream/80">{o.product_name}</p>
            <p className="text-[10px] text-cream/50">
              {o.option_name}
              {o.service_date ? ` · ${fmtServiceDate(o.service_date)}` : ''}
              {o.adults != null ? ` · ${o.adults} ad.${o.children ? ` ${o.children} men.` : ''}${o.infants ? ` ${o.infants} inf.` : ''}` : ''}
            </p>
          </div>
        )}
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            {o.seller_name ? (
              <p className="text-[10px] text-cream/50 truncate">
                <Link to={`/admin/sellers/${o.seller_id}`} className="hover:text-cream/80 transition">{o.seller_name}</Link>
                {' '}<span className="font-mono text-cream/30">{o.seller_alias ?? o.seller_code}</span>
              </p>
            ) : (
              <p className="text-[10px] text-cream/25">Sin recomendador</p>
            )}
          </div>
          <div className="flex items-center gap-3 shrink-0">
            {o.payment_method !== 'cash' && o.commission_amount_ars != null && (
              <span className="text-[10px] text-gold font-mono">Com. ARS {Math.round(o.commission_amount_ars).toLocaleString('es-AR')}</span>
            )}
            <Link to={`/admin/orders/${o.public_id}`} className="tap text-xs text-gold-soft hover:text-gold transition">Ver →</Link>
            <ExpandToggle open={expanded} onClick={onToggleExpand} />
          </div>
        </div>
      </div>

      {expanded && (
        <Collapse className="border-t border-gold/10 px-4 py-3 bg-ink-soft/20">
          <p className="text-[10px] uppercase tracking-wider text-gold-soft mb-2">Detalle</p>
          <OrderExtraDetails o={o} events={events} />
        </Collapse>
      )}
    </div>
  );
}

// ── Paginación ────────────────────────────────────────────────────────────────
function Pagination({ page, totalPages, onChange }: Readonly<{ page: number; totalPages: number; onChange: (p: number) => void }>) {
  if (totalPages <= 1) return null;
  return (
    <div className="flex items-center gap-2">
      <button type="button" onClick={() => onChange(page - 1)} disabled={page === 0}
        className="px-3 py-1.5 rounded-md border border-gold/20 text-xs text-cream/60 hover:text-cream hover:border-gold/40 disabled:opacity-30 disabled:cursor-not-allowed transition">
        ← Anterior
      </button>
      <span className="text-xs text-cream/40">{page + 1} / {totalPages}</span>
      <button type="button" onClick={() => onChange(page + 1)} disabled={page + 1 >= totalPages}
        className="px-3 py-1.5 rounded-md border border-gold/20 text-xs text-cream/60 hover:text-cream hover:border-gold/40 disabled:opacity-30 disabled:cursor-not-allowed transition">
        Siguiente →
      </button>
    </div>
  );
}

// ── Barra flotante de selección ───────────────────────────────────────────────
function SelectionBar({
  count, onClear, onDelete, onPurge, confirming, onConfirm, onCancelConfirm, deleting,
}: Readonly<{
  count: number;
  /** Borrar definitivamente (solo admin): undefined si el usuario no puede. */
  onPurge?: () => void;
  onClear: () => void;
  onDelete: () => void;
  confirming: boolean;
  onConfirm: () => void;
  onCancelConfirm: () => void;
  deleting: boolean;
}>) {
  if (count === 0) return null;
  return (
    <div className="fixed bottom-0 left-0 right-0 z-50 flex items-center justify-between gap-3 px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))] bg-ink border-t border-gold/20 shadow-2xl md:px-8">
      {!confirming ? (
        <>
          <p className="text-sm text-cream">
            <span className="font-semibold text-gold">{count}</span> {count === 1 ? 'orden seleccionada' : 'órdenes seleccionadas'}
          </p>
          <div className="flex items-center gap-3">
            <button type="button" onClick={onClear} className="text-xs text-cream/50 hover:text-cream transition">
              Deseleccionar todo
            </button>
            <button type="button" onClick={onDelete}
              className="px-4 py-1.5 rounded-md bg-ink-soft border border-gold/30 text-cream/70 text-xs font-medium hover:bg-gold/10 hover:text-cream transition">
              Archivar
            </button>
            {onPurge && (
              <button type="button" onClick={onPurge}
                className="px-4 py-1.5 rounded-md border border-bordeaux-light/50 text-bordeaux-light text-xs font-medium hover:bg-bordeaux-light/10 transition">
                Borrar…
              </button>
            )}
          </div>
        </>
      ) : (
        <>
          <p className="text-sm text-cream/80">
            ¿Archivar <span className="font-semibold text-gold">{count} {count === 1 ? 'orden' : 'órdenes'}</span>?
          </p>
          <div className="flex items-center gap-3">
            <button type="button" onClick={onCancelConfirm} disabled={deleting}
              className="text-xs text-cream/50 hover:text-cream transition disabled:opacity-40">
              Cancelar
            </button>
            <button type="button" onClick={onConfirm} disabled={deleting}
              className="px-4 py-1.5 rounded-md bg-gold/20 border border-gold/40 text-cream text-xs font-bold hover:bg-gold/30 transition disabled:opacity-60">
              {deleting ? 'Archivando…' : 'Sí, archivar'}
            </button>
          </div>
        </>
      )}
    </div>
  );
}

/** Filtros pedidos en la dirección (por ejemplo, desde un enlace del asistente). null si no pide ninguno. */
function filtersFromUrl(params: URLSearchParams): typeof EMPTY_FILTERS | null {
  const pedido = {
    status: params.get('estado') ?? '', ref: params.get('recomendador') ?? '',
    from: params.get('desde') ?? '', to: params.get('hasta') ?? '',
  };
  return Object.values(pedido).some(Boolean) ? { ...EMPTY_FILTERS, ...pedido } : null;
}

// ── Componente principal ───────────────────────────────────────────────────────
/**
 * Lista de órdenes del panel. Con `fixedSeller` es la pestaña "Órdenes" de la ficha de un recomendador: el
 * recomendador queda fijo (no se elige ni se borra con "Limpiar"), sin encabezado propio y sin pisar los filtros
 * guardados de la pantalla Órdenes general.
 */
export default function OrdersList({ fixedSeller }: Readonly<{ fixedSeller?: AdminSeller }> = {}) {
  const [searchParams] = useSearchParams();
  const fixedRef = fixedSeller?.code ?? null;
  const emptyFilters = fixedRef ? { ...EMPTY_FILTERS, ref: fixedRef } : EMPTY_FILTERS;
  const highlight = searchParams.get('highlight');
  const [orders, setOrders] = useState<AdminOrderListItem[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const { key: navKey } = useLocation();
  const [filters, setFilters] = useState(() => (fixedRef ? emptyFilters : filtersFromUrl(searchParams) ?? loadStoredFilters()));
  // Un enlace con otros filtros estando ya en la lista.
  const primeraVez = useRef(true);
  useEffect(() => {
    if (primeraVez.current) { primeraVez.current = false; return; }
    if (fixedRef) return;
    const pedido = filtersFromUrl(searchParams);
    if (pedido) setFilters(pedido);
  }, [navKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const [page, setPage] = useState(0);

  useEffect(() => {
    if (!fixedRef) localStorage.setItem(FILTERS_STORAGE_KEY, JSON.stringify(filters));
  }, [filters, fixedRef]);

  const clearFilters = () => setFilters(emptyFilters);
  const hasActiveFilters = Object.entries(filters).some(([k, v]) => v && !(fixedRef && k === 'ref'));

  // Para el segundo select (sub-vendedor): solo tiene sentido si el recomendador
  // elegido en `ref` tiene "Mi equipo" activado. Traemos la lista completa de
  // vendedores acá (no solo lo que ya carga SellerFilterSelect internamente) para
  // poder resolver su team_enabled/id a partir del código elegido.
  const [sellers, setSellers] = useState<AdminSeller[]>([]);
  const [members, setMembers] = useState<AdminSellerMember[]>([]);
  useEffect(() => { if (!fixedSeller) adminApi.sellers.list().then(setSellers).catch(() => {}); }, [fixedSeller]);
  const selectedSeller = useMemo(
    () => fixedSeller ?? sellers.find((s) => s.code === filters.ref) ?? null,
    [fixedSeller, sellers, filters.ref],
  );
  useEffect(() => {
    if (!selectedSeller?.team_enabled) { setMembers([]); return; }
    adminApi.sellers.members(selectedSeller.id).then(setMembers).catch(() => setMembers([]));
  }, [selectedSeller]);

  // Selección
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const { me } = useAdminAuth();
  const [purgeOpen, setPurgeOpen] = useState(false);
  const [purgeNote, setPurgeNote] = useState('');
  const [purging, setPurging] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);

  // Acordeón: qué orden está desplegada mostrando más detalle inline (solo lectura —
  // las acciones siguen viviendo en el detalle completo vía "Ver →"). Los eventos
  // (para "Antes"/"Sumados") se cargan recién al expandir, no de entrada para las
  // 10 órdenes de la página -- se cachean por orden así no se repide el pedido si
  // se colapsa y se vuelve a abrir la misma fila.
  const [expandedRow, setExpandedRow] = useState<string | null>(null);
  const [eventsByOrder, setEventsByOrder] = useState<Record<string, OrderEvent[]>>({});
  const [bookingModalOpen, setBookingModalOpen] = useState(false);

  function toggleExpand(publicId: string) {
    const next = expandedRow === publicId ? null : publicId;
    setExpandedRow(next);
    if (next && !eventsByOrder[next]) {
      adminApi.orders.events(next)
        .then((evs) => setEventsByOrder((prev) => ({ ...prev, [next]: evs })))
        .catch(() => {});
    }
  }

  // Mobile: filtros secundarios colapsados en un modal, para no tener que scrollear
  // pasando todo eso antes de ver las órdenes. El filtro por Estado queda siempre
  // visible en mobile (el más usado); el resto (búsqueda, vendedor, rango de
  // fechas) vive en el modal "Más filtros".
  const [filtersOpen, setFiltersOpen] = useState(false);
  const extraFilterCount = [fixedRef ? '' : filters.ref, filters.member_id, filters.from, filters.to].filter(Boolean).length;

  // No vaciamos `orders` al arrancar un reload: si ya había datos en pantalla
  // (ej. el admin tocó un filtro) los dejamos mientras llega la respuesta nueva,
  // así la tabla/cards no desaparecen y vuelven a aparecer en cada búsqueda —
  // solo se atenúan un toque (ver `loading` en el wrapper de mainContent).
  const reload = (currentFilters = filters) => {
    setLoading(true);
    setError(null);
    const params = Object.fromEntries(Object.entries(currentFilters).filter(([, v]) => v));
    adminApi.orders.list(params)
      .then((data) => { setOrders(data); setLoading(false); })
      .catch((err) => { setError((err as Error).message); setLoading(false); });
  };

  useEffect(() => {
    setPage(0);
    setSelected(new Set());
    setConfirming(false);
    reload();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filters]);

  // Push en vivo (AdminLayout): si entró una orden nueva pagada mientras el admin ya
  // está mirando esta pantalla, se refresca sola — sin esperar a que recargue a mano.
  useEffect(() => {
    const handler = () => reload();
    window.addEventListener(NEW_ORDER_PAID_EVENT, handler);
    return () => window.removeEventListener(NEW_ORDER_PAID_EVENT, handler);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filters]);

  // Venimos del detalle de una orden (?highlight=<public_id>): saltamos a la página
  // donde está y la resaltamos, para que el admin/vendedor no la pierda de vista.
  useEffect(() => {
    if (!highlight || !orders) return;
    const idx = orders.findIndex((o) => o.public_id === highlight);
    if (idx >= 0) setPage(Math.floor(idx / PAGE_SIZE));
  }, [highlight, orders]);

  useEffect(() => {
    if (!highlight || !orders) return;
    const t = setTimeout(() => {
      document.getElementById(`order-row-desktop-${highlight}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      document.getElementById(`order-row-mobile-${highlight}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 100);
    return () => clearTimeout(t);
  }, [highlight, orders, page]);

  const totalPages = Math.ceil((orders?.length ?? 0) / PAGE_SIZE);
  const paginated = orders?.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE) ?? [];
  const pageIds = paginated.map((o) => o.public_id);
  const allPageSelected = pageIds.length > 0 && pageIds.every((id) => selected.has(id));
  const somePageSelected = pageIds.some((id) => selected.has(id));

  function toggleSelectAll() {
    setSelected((prev) => {
      const next = new Set(prev);
      if (allPageSelected) {
        pageIds.forEach((id) => next.delete(id));
      } else {
        pageIds.forEach((id) => next.add(id));
      }
      return next;
    });
  }

  function toggleSelect(publicId: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(publicId)) next.delete(publicId); else next.add(publicId);
      return next;
    });
  }

  // Borrado definitivo en lote (solo admin): motivo + escribir BORRAR; el servidor puede pedir confirmaciones extra (todo o nada).
  async function handlePurge() {
    setPurging(true);
    let withoutRefund = false;
    let confirmSettled = false;
    const ids = Array.from(selected);
    try {
      for (;;) {
        try {
          const r = await adminApi.orders.bulkDeletePermanently(ids, purgeNote.trim(), withoutRefund, confirmSettled);
          toast(r.deleted === 1 ? 'Orden borrada definitivamente' : `${r.deleted} órdenes borradas definitivamente`, {
            detail: 'Ya no existen en el panel ni en el portal del recomendador. Quedó anotado quién las borró y por qué.',
          });
          setSelected(new Set());
          setPurgeOpen(false);
          setPurgeNote('');
          reload();
          return;
        } catch (err) {
          const e = err as { message: string; details?: { code?: string } };
          const code = e.details?.code;
          const needsRefundOk = code === 'REFUND_REQUIRED' && !withoutRefund;
          const needsSettledOk = code === 'SETTLED_CONFIRM_REQUIRED' && !confirmSettled;
          if (!needsRefundOk && !needsSettledOk) { setPurgeOpen(false); setError(e.message); return; }
          const question = needsRefundOk
            ? '¿Confirmás que el dinero YA se devolvió por fuera del sistema (o que nunca hubo un cobro real)? Se borran igual.'
            : '¿Borrarlas igual? Después hay que ajustar las cuentas con el recomendador a mano.';
          if (!await confirmDialog(`${e.message}\n\n${question}`, { title: 'Confirmación requerida', confirmLabel: 'Sí, borrar igual', danger: true })) { setPurgeOpen(false); return; }
          if (needsRefundOk) withoutRefund = true; else confirmSettled = true;
        }
      }
    } finally {
      setPurging(false);
    }
  }

  async function handleBulkDelete() {
    setDeleting(true);
    try {
      await adminApi.orders.bulkArchive(Array.from(selected));
      toast(selected.size === 1 ? 'Orden archivada' : `${selected.size} órdenes archivadas`, {
        detail: 'Salen de esta lista pero no se borran: quedan en el Archivo y se pueden restaurar.',
        action: { label: 'Ver archivo', to: '/admin/orders/archivo' },
      });
      setSelected(new Set());
      setConfirming(false);
      reload();
    } catch (err) {
      setError((err as Error).message);
      setConfirming(false);
    } finally {
      setDeleting(false);
    }
  }

  let mainContent: React.ReactNode;
  if (!orders && loading) {
    mainContent = (
      <div className="space-y-3">
        {SKELETON_KEYS.map((k) => (
          <div key={k} className="h-[120px] rounded-xl bg-ink-soft/60 animate-pulse" />
        ))}
      </div>
    );
  } else if (orders && orders.length === 0) {
    mainContent = (
      <p className="text-cream/60 text-sm py-12 text-center">Sin órdenes para los filtros aplicados.</p>
    );
  } else if (orders && orders.length > 0) {
    const pluralSuffix = orders.length === 1 ? '' : 'es';
    mainContent = (
      <>
        {/* ── Mobile: cards ── */}
        <div className="xl:hidden space-y-3 mb-4">
          {paginated.map((o) => (
            <OrderCard
              key={o.id}
              o={o}
              selected={selected.has(o.public_id)}
              onToggle={() => toggleSelect(o.public_id)}
              highlighted={o.public_id === highlight}
              expanded={expandedRow === o.public_id}
              onToggleExpand={() => toggleExpand(o.public_id)}
              events={eventsByOrder[o.public_id]}
            />
          ))}
        </div>

        {/* ── Desktop: tabla ── */}
        <div className="hidden xl:block rounded-2xl border border-gold/15 overflow-hidden mb-4 bg-ink-soft/20 shadow-lg shadow-black/20">
          <table className="w-full text-sm">
            <thead className="bg-ink-soft/60 text-cream/60 text-[10px] font-medium uppercase tracking-wider border-b border-gold/15">
              <tr>
                <th className="py-2 px-2 w-8">
                  <Checkbox
                    checked={allPageSelected}
                    indeterminate={somePageSelected && !allPageSelected}
                    onChange={toggleSelectAll}
                    aria-label="Seleccionar todas las órdenes de esta página"
                  />
                </th>
                <th className="text-left py-2.5 px-3">Fecha</th>
                <th className="text-left py-2.5 px-3">Cliente</th>
                <th className="text-left py-2.5 px-3">Servicio</th>
                <th className="text-left py-2.5 px-3">Recomendador</th>
                <th className="text-left py-2.5 px-3">Estado</th>
                <th className="text-right py-2.5 px-3 whitespace-nowrap">Total / Neto</th>
                <th className="text-right py-2.5 px-3">Incentivo</th>
                <th className="py-2.5 px-3"><span className="sr-only">Acciones</span></th>
              </tr>
            </thead>
            <tbody>
              {paginated.map((o) => (
                <Fragment key={o.id}>
                <tr
                  id={`order-row-desktop-${o.public_id}`}
                  className={`border-t border-gold/5 transition cursor-pointer ${
                    o.public_id === highlight
                      ? 'bg-gold/10 border-y-2 border-y-gold/60'
                      : selected.has(o.public_id) ? 'bg-gold/5' : 'hover:bg-gold/5 hover:shadow-[inset_0_0_0_1px_rgba(200,168,90,0.35)]'
                  }`}
                  onClick={() => toggleSelect(o.public_id)}
                >
                  <td className="py-2.5 pl-3 pr-1 w-8" onClick={(e) => e.stopPropagation()}>
                    <Checkbox
                      checked={selected.has(o.public_id)}
                      onChange={() => toggleSelect(o.public_id)}
                      aria-label={`Seleccionar orden de ${o.customer_name}`}
                    />
                  </td>
                  <td className="py-2.5 px-3 text-cream/70 text-[11px] tabular-nums whitespace-nowrap">
                    <p>{fmtShortDate(o.created_at)}</p>
                    <p className="mt-1 text-[10px] text-cream/35">{fmtTime(o.created_at)}</p>
                  </td>
                  <td className="py-2.5 px-3 max-w-0 w-[24%]" onClick={(e) => e.stopPropagation()}>
                    <p className="flex items-center gap-1.5 min-w-0">
                      {!o.admin_viewed_at && <NewDot />}
                      <Link to={`/admin/orders/${o.public_id}`} title={o.customer_name}
                        className={`truncate text-[12px] hover:text-gold ${o.admin_viewed_at ? 'text-cream/90' : 'text-cream font-semibold'}`}>
                        {o.customer_name}
                      </Link>
                    </p>
                    <p className="mt-1 text-[10px] text-cream/40 truncate" title={o.customer_email}>{o.customer_email}</p>
                  </td>
                  <td className="py-2.5 px-3 max-w-0 w-[22%]">
                    <p className="truncate text-cream/85 text-[12px]" title={o.option_name ?? undefined}>{o.option_name}</p>
                    <p className="mt-1 truncate text-[10px] text-cream/40" title={o.product_name ?? undefined}>{o.product_name}{o.service_date ? ` · ${fechaCorta(o.service_date)}` : ''}</p>
                  </td>
                  <td className="py-2.5 px-3 max-w-[180px]" onClick={(e) => e.stopPropagation()}>
                    {o.seller_name ? (
                      <>
                        <Link to={`/admin/sellers/${o.seller_id}`} title={o.seller_name} className="block truncate text-[12px] text-cream/80 hover:text-gold">{o.seller_name}</Link>
                        <p className="mt-1 truncate font-mono text-[10px] text-cream/40">{o.seller_alias ?? o.seller_code}</p>
                      </>
                    ) : <span className="text-[12px] text-cream/30">Sin recomendador</span>}
                  </td>
                  <td className="py-2.5 px-3 whitespace-nowrap">
                    <StatusPill status={o.status} />
                    <PaymentMeta o={o} />
                  </td>
                  <td className="py-2.5 px-3 text-right text-cream/85 tabular-nums text-[12px] whitespace-nowrap">
                    {orderTotalDisplay(o)}
                  </td>
                  <td className="py-2.5 px-3 text-right text-gold tabular-nums text-[12px] whitespace-nowrap">
                    {o.payment_method !== 'cash' && o.commission_amount_ars != null
                      ? `ARS ${Math.round(o.commission_amount_ars).toLocaleString('es-AR')}`
                      : <span className="text-cream/30">—</span>}
                  </td>
                  <td className="py-2.5 px-3 text-right whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                    <div className="flex items-center justify-end gap-2">
                      <Link to={`/admin/orders/${o.public_id}`} className="text-gold-soft hover:text-gold text-[11px]">Ver →</Link>
                      <ExpandToggle
                        open={expandedRow === o.public_id}
                        onClick={() => toggleExpand(o.public_id)}
                      />
                    </div>
                  </td>
                </tr>
                {expandedRow === o.public_id && (
                  <tr className="border-t border-gold/5 bg-ink-soft/20">
                    <td colSpan={9} className="px-6 py-2.5">
                      <p className="text-[10px] uppercase tracking-wider text-gold-soft mb-2">Detalle</p>
                      <Collapse className="max-w-xl">
                        <OrderExtraDetails o={o} events={eventsByOrder[o.public_id]} twoColumns />
                      </Collapse>
                    </td>
                  </tr>
                )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>

        {/* ── Pie: conteo + paginación ── */}
        <div className="flex items-center justify-between gap-4">
          <p className="text-xs text-cream/30">
            {orders.length} orden{pluralSuffix}
          </p>
          <Pagination page={page} totalPages={totalPages} onChange={(p) => { setPage(p); setConfirming(false); }} />
        </div>
      </>
    );
  }

  return (
    <div className={`${fixedSeller ? '' : 'p-4 md:p-8 max-w-7xl'} ${selected.size > 0 ? 'pb-24' : ''}`}>
      {!fixedSeller && (
      <header className="mb-4 md:mb-8 flex items-start justify-between gap-4 flex-wrap">
        <div>
          <p className="text-xs uppercase tracking-[0.3em] text-gold-soft">Ventas</p>
          <h1 className="mt-1 font-display text-[1.65rem] md:text-4xl text-cream">Órdenes</h1>
        </div>
        <div className="flex items-center gap-2 mt-1">
          <button
            type="button"
            onClick={() => setBookingModalOpen(true)}
            className="btn-primary !px-3.5 !py-2 text-xs"
          >
            <Plus className="h-3.5 w-3.5" strokeWidth={2.4} aria-hidden /> Nueva reserva
          </button>
          <Link to="/admin/orders/archivo" className="btn-ghost !px-3 !py-2 text-xs">
            <Archive className="h-3.5 w-3.5" strokeWidth={1.9} aria-hidden /> Archivo
          </Link>
        </div>
      </header>
      )}

      {bookingModalOpen && (
        <AdminBookingModal onClose={() => setBookingModalOpen(false)} onCreated={() => reload()} />
      )}

      {/* ── Mobile: Estado siempre visible (el filtro más usado) + botón "Más filtros" ── */}
      <div className="md:hidden flex items-center gap-2 mb-4">
        <SimpleSelect className="flex-1" options={STATUS_OPTIONS} value={filters.status}
          onChange={(v) => setFilters({ ...filters, status: v })} />
        <button
          type="button"
          onClick={() => setFiltersOpen(true)}
          className="btn-ghost relative shrink-0 !px-3 !py-2 text-xs whitespace-nowrap"
        >
          <SlidersHorizontal className="h-3.5 w-3.5" strokeWidth={1.9} aria-hidden /> Más filtros
          {extraFilterCount > 0 && (
            <span className="absolute -top-1.5 -right-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-gold px-1 text-[9px] font-bold text-ink leading-none">
              {extraFilterCount}
            </span>
          )}
        </button>
        {hasActiveFilters && (
          <button
            type="button"
            onClick={clearFilters}
            className="shrink-0 text-xs text-cream/40 hover:text-cream/70 transition underline underline-offset-2"
          >
            Limpiar
          </button>
        )}
      </div>

      {/* ── Desktop: todos los filtros inline ── */}
      <div className="hidden md:flex md:flex-wrap items-center gap-2 mb-4">
        {!fixedSeller && (
          <SellerFilterSelect className="flex-1 min-w-[220px]" value={filters.ref}
            onChange={(v) => setFilters({ ...filters, ref: v, member_id: '' })} />
        )}
        {selectedSeller?.team_enabled && members.length > 0 && (
          <SimpleSelect className="w-52" value={filters.member_id}
            onChange={(v) => setFilters({ ...filters, member_id: v })}
            options={[
              { value: '', label: 'Todo el equipo' },
              ...members.map((m) => ({ value: String(m.id), label: m.is_active ? m.name : `${m.name} (inactivo)` })),
            ]} />
        )}
        <DateRangePicker className="flex-1 min-w-[220px]" from={filters.from} to={filters.to}
          onChange={(from, to) => setFilters({ ...filters, from, to })} />
        <SimpleSelect className="w-56" options={STATUS_OPTIONS} value={filters.status}
          onChange={(v) => setFilters({ ...filters, status: v })} />
        {hasActiveFilters && (
          <button
            type="button"
            onClick={clearFilters}
            className="shrink-0 text-xs text-cream/40 hover:text-cream/70 transition underline underline-offset-2"
          >
            Limpiar filtros
          </button>
        )}
      </div>

      {filtersOpen && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto p-4 py-8 bg-ink/85 backdrop-blur-sm animate-modal-backdrop"
          onClick={() => setFiltersOpen(false)}
        >
          <BackClose onClose={() => setFiltersOpen(false)} />
          <div
            className="relative w-full max-w-md rounded-2xl bg-ink-soft border border-gold/20 p-6 animate-modal-panel"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setFiltersOpen(false)}
              aria-label="Cerrar"
              className="absolute right-4 top-4 flex h-9 w-9 items-center justify-center rounded-xl border border-cream/15 bg-ink/60 text-cream/70 hover:text-cream active:scale-95 transition"
            >
              <X className="h-4 w-4" strokeWidth={2} aria-hidden />
            </button>
            <div className="flex items-center justify-between mb-4 pr-10">
              <p className="text-xs uppercase tracking-[0.3em] text-gold-soft">Más filtros</p>
              {extraFilterCount > 0 && (
                <button
                  type="button"
                  onClick={() => setFilters({ ...filters, ref: fixedRef ?? '', member_id: '', from: '', to: '' })}
                  className="text-xs text-cream/40 hover:text-cream/70 transition"
                >
                  Limpiar
                </button>
              )}
            </div>
            <div className="space-y-3">
              {!fixedSeller && (
                <label className="block">
                  <span className="block text-xs text-cream/50 mb-1">Recomendador</span>
                  <SellerFilterSelect value={filters.ref} className="w-full"
                    onChange={(v) => setFilters({ ...filters, ref: v, member_id: '' })} />
                </label>
              )}
              {selectedSeller?.team_enabled && members.length > 0 && (
                <label className="block">
                  <span className="block text-xs text-cream/50 mb-1">Sub-vendedor</span>
                  <SimpleSelect value={filters.member_id} className="w-full"
                    onChange={(v) => setFilters({ ...filters, member_id: v })}
                    options={[
                      { value: '', label: 'Todo el equipo' },
                      ...members.map((m) => ({ value: String(m.id), label: m.is_active ? m.name : `${m.name} (inactivo)` })),
                    ]} />
                </label>
              )}
              <label className="block">
                <span className="block text-xs text-cream/50 mb-1">Rango de fechas</span>
                <DateRangePicker from={filters.from} to={filters.to} className="block w-full"
                  onChange={(from, to) => setFilters({ ...filters, from, to })} />
              </label>
            </div>
          </div>
        </div>
      )}

      {error && (
        <div role="alert" className="rounded-md border border-bordeaux-light/40 bg-bordeaux-deep/20 p-3 text-sm text-cream/90 mb-4">{error}</div>
      )}

      <div className={`transition-opacity duration-150 ${loading && orders ? 'opacity-50' : 'opacity-100'}`}>
        {mainContent}
      </div>

      <SelectionBar
        count={selected.size}
        onClear={() => { setSelected(new Set()); setConfirming(false); }}
        onDelete={() => setConfirming(true)}
        onPurge={me && me.admin.role !== 'operator' ? () => setPurgeOpen(true) : undefined}
        confirming={confirming}
        onConfirm={handleBulkDelete}
        onCancelConfirm={() => setConfirming(false)}
        deleting={deleting}
      />

      <ConfirmDialog
        open={purgeOpen}
        title="Borrar definitivamente"
        message={
          <>
            <p>Vas a borrar <strong className="text-cream">{selected.size} {selected.size === 1 ? 'orden' : 'órdenes'}</strong> de la base. No se puede deshacer ni restaurar: desaparecen también del portal del recomendador y de sus liquidaciones. Si solo querés sacarlas de la vista, archivalas.</p>
            <label className="mt-3 block text-xs text-cream/60" htmlFor="bulk-purge-note">Motivo (queda anotado)</label>
            <input
              id="bulk-purge-note" type="text" value={purgeNote} onChange={(e) => setPurgeNote(e.target.value)} maxLength={200}
              placeholder="Ej: órdenes de prueba de los primeros clientes" className="input mt-1 w-full text-sm"
            />
          </>
        }
        confirmLabel="Borrar para siempre"
        requireText="BORRAR"
        confirmDisabled={purgeNote.trim().length < 5}
        loading={purging}
        onConfirm={handlePurge}
        onCancel={() => setPurgeOpen(false)}
      />
    </div>
  );
}
