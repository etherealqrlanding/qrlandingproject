import RotatingSubtitle from '../../components/ui/RotatingSubtitle';
import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { sellerApi, SellerApiError, type SellerArchivedOrder, type SellerMember, type ArchivePage } from '../../lib/sellerApi';
import DetailRow from '../../components/DetailRow';
import SimpleSelect from '../../components/SimpleSelect';
import DateRangePicker from '../../components/DateRangePicker';
import Collapse from '../../components/Collapse';
import { paymentLabel } from '../../lib/paymentLabels';
import Tabs from '../../components/ui/Tabs';
import IconBox from '../../components/ui/IconBox';
import { Archive, Check, ChevronLeft, ChevronRight, Download, RotateCcw } from 'lucide-react';
import { numeroReserva, ars } from '../../lib/formato';
import { toast } from '../../lib/toast';

const STATUS_TABS = [
  { value: '', label: 'Todas' },
  { value: 'cancelled', label: 'Canceladas' },
  { value: 'refunded', label: 'Reintegradas' },
  { value: 'expired', label: 'Vencidas' },
  { value: 'settled', label: 'Rendidas' },
];

const STATUS_LABEL: Record<string, string> = {
  paid: 'Pagada', pending: 'Pendiente', cancelled: 'Cancelada',
  refunded: 'Reintegrada', expired: 'Vencida', failed: 'Fallida',
};
const STATUS_COLOR: Record<string, string> = {
  paid: 'text-emerald-300 border-emerald-400/30 bg-emerald-400/10',
  pending: 'text-amber-300 border-amber-400/30 bg-amber-400/10',
  cancelled: 'text-cream/50 border-cream/15 bg-cream/[0.04]',
  refunded: 'text-blue-300 border-blue-400/30 bg-blue-400/10',
  expired: 'text-cream/45 border-cream/15 bg-cream/[0.04]',
  failed: 'text-bordeaux-light border-bordeaux-light/35 bg-bordeaux-light/10',
};
const CANCELLED_BY_LABEL: Record<string, string> = {
  seller: 'Vos',
  admin: 'El operador',
};

function fmtDate(iso: string) {
  return new Date(iso).toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: '2-digit' });
}
function fmtArs(n: number) {
  return `${ars(n)}`;
}

const PAGE_SIZE = 20;

export default function SellerArchive() {
  const [searchParams, setSearchParams] = useSearchParams();
  // Llega desde "Mi cuenta": muestra solo esa orden, ya abierta.
  const order = searchParams.get('order') ?? '';
  const [data, setData] = useState<ArchivePage<SellerArchivedOrder> | null>(null);
  // Precarga el filtro de estado si se llega con ?status=... (ej. desde la notificación
  // de rendición, que apunta acá con status=settled para mostrar directo "Rendidas").
  const [status, setStatus] = useState(() => {
    const s = searchParams.get('status') ?? '';
    return STATUS_TABS.some((t) => t.value === s) ? s : '';
  });
  const [memberId, setMemberId] = useState(''); // '' = todos
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [members, setMembers] = useState<SellerMember[]>([]);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [restoring, setRestoring] = useState<string | null>(null);
  const [restoreMsg, setRestoreMsg] = useState<string | null>(null);

  useEffect(() => {
    sellerApi.members.list().then((list) => setMembers(list.filter((m) => m.is_active))).catch(() => {});
  }, []);

  const memberOptions = useMemo(
    () => [{ value: '', label: 'Todos (equipo)' }, ...members.map((m) => ({ value: String(m.id), label: m.name }))],
    [members],
  );

  const load = () => {
    setLoading(true);
    setError(null);
    return sellerApi.archive.list({
      page, limit: PAGE_SIZE,
      ...(status ? { status } : {}),
      ...(memberId ? { member_id: Number(memberId) } : {}),
      ...(order ? { order } : {}),
      ...(from ? { from } : {}),
      ...(to ? { to } : {}),
    })
      .then((res) => { setData(res); setLoading(false); })
      .catch((e) => { setError((e as Error).message); setLoading(false); });
  };

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    sellerApi.archive.list({
      page, limit: PAGE_SIZE,
      ...(status ? { status } : {}),
      ...(memberId ? { member_id: Number(memberId) } : {}),
      ...(order ? { order } : {}),
      ...(from ? { from } : {}),
      ...(to ? { to } : {}),
    })
      .then((res) => { if (!cancelled) { setData(res); setLoading(false); if (order) setExpanded(order); } })
      .catch((e) => { if (!cancelled) { setError((e as Error).message); setLoading(false); } });
    return () => { cancelled = true; };
  }, [page, status, memberId, from, to, order]);

  function handleStatus(v: string) { setStatus(v); setPage(1); setExpanded(null); }
  function handleMember(v: string) { setMemberId(v); setPage(1); setExpanded(null); }
  function handleDateRange(f: string, t: string) { setFrom(f); setTo(t); setPage(1); setExpanded(null); }

  async function handleRestore(publicId: string) {
    setRestoring(publicId);
    setRestoreMsg(null);
    try {
      await sellerApi.archive.restore(publicId);
      setRestoreMsg('✓ Orden restaurada a "Órdenes".');
      toast('Orden restaurada', { detail: 'Vuelve a aparecer en tus órdenes.', action: { label: 'Ir a Órdenes', to: '/seller/ventas' } });
      setExpanded(null);
      await load();
    } catch (err) {
      setRestoreMsg(`Error: ${(err as SellerApiError).message}`);
    } finally {
      setRestoring(null);
    }
  }

  async function handleDownload() {
    const { supabase } = await import('../../lib/supabase');
    const token = (await supabase.auth.getSession()).data.session?.access_token;
    if (!token) return;
    const url = sellerApi.archive.downloadUrl({
      ...(status ? { status } : {}),
      ...(memberId ? { member_id: Number(memberId) } : {}),
      ...(from ? { from } : {}),
      ...(to ? { to } : {}),
    });
    const res = await fetch(url, { headers: { Authorization: `Bearer ${token}`, 'ngrok-skip-browser-warning': 'true' } });
    if (!res.ok) return;
    const blob = await res.blob();
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'archivo.csv'; a.click();
    URL.revokeObjectURL(a.href);
  }

  const orders = data?.orders ?? [];
  const total = data?.total ?? 0;
  const totalPages = data?.total_pages ?? 1;

  return (
    <div className="p-4 md:p-8 max-w-3xl">
      <header className="mb-2 md:mb-3 flex items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-[1.65rem] md:text-4xl text-cream">Archivo</h1>
          <RotatingSubtitle
            lines={[
              "Tus órdenes terminadas o rendidas. No se borran — siempre disponibles acá.",
              "Si archivaste una orden por error, podés restaurarla",
              "Descargá tu archivo para llevar tu propio registro",
            ]}
          />
        </div>
        <button type="button" onClick={handleDownload} disabled={loading || total === 0}
          className="btn-ghost mt-1 !px-3 !py-1.5 text-xs whitespace-nowrap">
          <Download className="h-3.5 w-3.5" strokeWidth={1.9} aria-hidden /> CSV
        </button>
      </header>

      {order && (
        <div className="mb-5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-gold/25 bg-gold/5 px-4 py-2.5 text-sm text-cream/80">
          <span>Estás viendo una sola orden</span>
          <button type="button" onClick={() => { setSearchParams({}, { replace: true }); setExpanded(null); }} className="text-gold hover:text-gold-soft underline underline-offset-2">Ver todo el Archivo</button>
        </div>
      )}

      {/* Tabs de estado + filtro de sub-vendedor (si tiene equipo) + rango de fechas. Con una sola orden no hacen falta. */}
      <div className={`flex-wrap items-center gap-2 mb-5 ${order ? 'hidden' : 'flex'}`}>
        <Tabs
          className="min-w-0 max-w-full"
          value={status}
          onChange={handleStatus}
          tabs={STATUS_TABS.map((t) => ({ id: t.value, label: t.label }))}
        />
        <div className="flex items-center gap-2 sm:ml-auto">
          {members.length > 0 && (
            <SimpleSelect className="w-40 shrink-0" options={memberOptions} value={memberId} onChange={handleMember} />
          )}
          <DateRangePicker className="w-56 shrink-0" from={from} to={to} onChange={handleDateRange} />
        </div>
      </div>

      {restoreMsg && (
        <div className="rounded-xl border border-gold/25 bg-gold/5 px-4 py-2 text-sm text-gold mb-4">{restoreMsg}</div>
      )}
      {error && (
        <div role="alert" className="rounded-xl border border-bordeaux-light/40 bg-bordeaux-deep/20 p-3 text-sm text-cream/90 mb-4">{error}</div>
      )}

      {loading && orders.length === 0 ? (
        <div className="space-y-3">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="h-20 rounded-2xl bg-ink-soft/60 animate-pulse" />
          ))}
        </div>
      ) : orders.length === 0 ? (
        <div className="flex flex-col items-center rounded-2xl border border-gold/15 bg-ink-soft/30 p-8 md:p-12 text-center">
          <IconBox icon={Archive} className="mb-3" />
          <p className="text-cream/55 text-sm">
            {order ? 'Esta orden ya no está en el Archivo: buscala en Órdenes.' : status || memberId || from || to ? 'Sin órdenes en esta categoría.' : 'Tu archivo está vacío.'}
          </p>
        </div>
      ) : (
        <div className={`space-y-3 transition-opacity duration-150 ${loading ? 'opacity-50' : 'opacity-100'}`}>
          {orders.map((o) => {
            const isOpen = expanded === o.public_id;
            const canRestore = !!o.archived_at || !!o.net_settled_at;
            return (
              <div key={o.public_id} className={`rounded-2xl border overflow-hidden shadow-md shadow-black/15 transition ${isOpen ? 'border-gold/80 ring-1 ring-gold/50 bg-ink-soft/60' : 'border-gold/15 bg-ink-soft/40'}`}>
                <div
                  onClick={() => setExpanded(isOpen ? null : o.public_id)}
                  className="p-4 cursor-pointer select-none"
                >
                  <div className="flex items-start justify-between gap-3 mb-2">
                    <div className="min-w-0">
                      <p className="text-cream font-medium truncate">{o.customer_name}</p>
                      <p className="text-cream/40 text-[11px] truncate">{o.customer_email}</p>
                    </div>
                    <span className={`text-[10px] font-medium px-2 py-0.5 rounded-full border flex-shrink-0 ${STATUS_COLOR[o.status] ?? 'text-cream/50 border-cream/20'}`}>
                      {STATUS_LABEL[o.status] ?? o.status}
                    </span>
                  </div>
                  <p className="text-cream/70 text-xs truncate mb-0.5">{o.product_name ?? '—'}</p>
                  <div className="flex items-center justify-between text-[11px] text-cream/40">
                    <span>{o.option_name ?? '—'}{o.service_date ? ` · ${fmtDate(o.service_date + 'T00:00:00')}` : ''}</span>
                    <span className="font-mono text-cream/70">{fmtArs(o.total_ars)}</span>
                  </div>
                  <div className="mt-2 flex items-center justify-between">
                    {(o.archived_at || o.net_settled_at) ? (
                      <div className="flex gap-3 text-[10px] text-cream/30">
                        {o.net_settled_at && <span>Rendida {fmtDate(o.net_settled_at)}</span>}
                        {o.archived_at && <span>Archivada {fmtDate(o.archived_at)}</span>}
                      </div>
                    ) : <span />}
                    <ChevronRight aria-hidden className={`h-4 w-4 text-gold/60 transition-transform duration-200 ${isOpen ? 'rotate-90' : ''}`} strokeWidth={2} />
                  </div>
                </div>

                {isOpen && (
                  <Collapse className="border-t border-gold/10 px-4 py-3 bg-ink-soft/20 space-y-1.5">
                    <p className="text-[10px] md:text-xs uppercase tracking-wider text-gold-soft mb-2">Detalle</p>
                    <DetailRow label="Email">{o.customer_email}</DetailRow>
                    {o.customer_phone && <DetailRow label="Teléfono">{o.customer_phone}</DetailRow>}
                    {o.customer_nationality && <DetailRow label="Nacionalidad">{o.customer_nationality}</DetailRow>}
                    {o.product_name && <DetailRow label="Casa / Show">{o.product_name}</DetailRow>}
                    {o.option_name && <DetailRow label="Opción">{o.option_name}</DetailRow>}
                    {o.service_date && <DetailRow label="Fecha servicio">{fmtDate(o.service_date + 'T00:00:00')}</DetailRow>}
                    {(o.adults != null) && (
                      <DetailRow label="Pasajeros">
                        {o.adults} adulto{o.adults !== 1 ? 's' : ''}{(o.children ?? 0) > 0 ? ` · ${o.children} menor(es)` : ''}{(o.infants ?? 0) > 0 ? ` · ${o.infants} infante(s)` : ''}
                      </DetailRow>
                    )}
                    <DetailRow label="Pago">{paymentLabel(o.payment_method)}</DetailRow>
                    <DetailRow label="Total"><span className="text-cream font-mono">{fmtArs(o.total_ars)}</span></DetailRow>
                    {o.commission_amount_ars != null && o.commission_amount_ars > 0 && (
                      <DetailRow label="Tu incentivo por recomendación"><span className="text-gold font-mono">{fmtArs(o.commission_amount_ars)}</span></DetailRow>
                    )}
                    {/* En efectivo no le liquidamos nada: es él quien nos rinde el neto. */}
                    <DetailRow label={o.payment_method === 'cash' ? 'Neto rendido' : 'Te liquidamos'}>
                      {(o.payment_method === 'cash' ? o.net_settled_at : o.paid_to_seller_at)
                        ? <span className="inline-flex items-center gap-1 text-emerald-300"><Check className="h-3.5 w-3.5" strokeWidth={2.4} aria-hidden /> {fmtDate((o.payment_method === 'cash' ? o.net_settled_at : o.paid_to_seller_at)!)}</span>
                        : <span className="text-cream/30">—</span>}
                    </DetailRow>
                    {o.status === 'cancelled' && (o.cancelled_by || o.cancel_reason) && (
                      <>
                        {o.cancelled_by && <DetailRow label="Cancelada por">{CANCELLED_BY_LABEL[o.cancelled_by] ?? o.cancelled_by}</DetailRow>}
                        {o.cancelled_at && <DetailRow label="Fecha cancelación">{fmtDate(o.cancelled_at)}</DetailRow>}
                        {o.cancel_reason && (
                          <div className="pt-1">
                            <p className="text-cream/40 text-xs mb-0.5">Motivo</p>
                            <p className="text-cream/70 text-xs italic">"{o.cancel_reason}"</p>
                          </div>
                        )}
                      </>
                    )}
                    <DetailRow label="N° de reserva"><span className="font-mono font-semibold text-gold-soft">{numeroReserva(o.order_number, o.public_id)}</span></DetailRow>

                    {canRestore && (
                      <div className="mt-3 pt-3 border-t border-gold/10">
                        <button
                          type="button"
                          onClick={(e) => { e.stopPropagation(); handleRestore(o.public_id); }}
                          disabled={restoring === o.public_id}
                          className="btn-ghost w-full"
                        >
                          {restoring === o.public_id ? 'Restaurando...' : <><RotateCcw className="h-4 w-4" strokeWidth={1.9} aria-hidden /> Restaurar a Órdenes</>}
                        </button>
                      </div>
                    )}
                  </Collapse>
                )}
              </div>
            );
          })}
        </div>
      )}

      {totalPages > 1 && (
        <div className="flex items-center justify-between mt-6">
          <p className="text-xs text-cream/40">{total} total · pág {page}/{totalPages}</p>
          <div className="flex gap-2">
            <button type="button" disabled={page <= 1 || loading} onClick={() => setPage(page - 1)}
              className="btn-ghost !px-2.5 !py-1.5" aria-label="Página anterior">
              <ChevronLeft className="h-4 w-4" strokeWidth={2} aria-hidden />
            </button>
            <button type="button" disabled={page >= totalPages || loading} onClick={() => setPage(page + 1)}
              className="btn-ghost !px-2.5 !py-1.5" aria-label="Página siguiente">
              <ChevronRight className="h-4 w-4" strokeWidth={2} aria-hidden />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
