// "Mi cuenta" (antes "Liquidaciones"): ¿cómo están mis números? Lo que falta cobrar, lo cobrado, lo que hay que
// rendir y el historial con las dos cosas: incentivos que liquidamos y rendiciones que recibimos.
import RotatingSubtitle from '../../components/ui/RotatingSubtitle';
import { Fragment, useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { sellerApi, SellerApiError, SELLER_NOTIFICATION_EVENT, type SellerAccount as Account, type SellerAccountEntry, type SellerAccountOrder } from '../../lib/sellerApi';
import { useSellerAuth } from '../../hooks/useSellerAuth';
import Collapse from '../../components/Collapse';
import StatCard from '../../components/seller/StatCard';
import { paymentLabel } from '../../lib/paymentLabels';
import Pagination from '../../components/ui/Pagination';
import IconBox from '../../components/ui/IconBox';
import DetailRow from '../../components/DetailRow';
import { ArrowRight, BadgeCheck, ChevronRight, HandCoins, Hourglass, Wallet } from 'lucide-react';
import { revealCard } from '../../lib/scrollToTarget';
import { ars, fechaCorta, numeroReserva } from '../../lib/formato';
import { monthName, reservas, reservationsRange, showsCash } from '../../lib/sellerSummary';

const PAGE_SIZE = 10;

type Row = Omit<SellerAccountEntry, 'date'> & { key: string; date: string | null };
type DetailState = { loading: boolean; orders: SellerAccountOrder[] | null; error: string | null };

const diaBA = (iso: string) => new Date(iso).toLocaleDateString('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' });

const conceptLabel = (r: Row) => (r.concept === 'rendicion' ? 'Rendición' : 'Incentivos');
const detailLabel = (r: Row) => (r.concept === 'rendicion'
  ? `Neto de ${reservas(r.orders_count)} en efectivo`
  : reservationsRange(r.orders_count, r.from_date, r.to_date));

function StatusPill({ r }: Readonly<{ r: Row }>) {
  const [label, cls] = r.date == null
    ? ['A cobrar', 'border-gold/40 bg-gold/10 text-gold']
    : [r.concept === 'rendicion' ? 'Recibida' : 'Pagado', 'border-emerald-400/35 bg-emerald-400/10 text-emerald-300'];
  return <span className={`inline-block whitespace-nowrap rounded-full border px-2.5 py-0.5 text-[11px] ${cls}`}>{label}</span>;
}

const cuantos = (n: number, uno: string, varios: string) => (n > 0 ? [`${n} ${n === 1 ? uno : varios}`] : []);
const pax = (o: SellerAccountOrder) =>
  [...cuantos(o.adults, 'adulto', 'adultos'), ...cuantos(o.children, 'menor', 'menores'), ...cuantos(o.infants ?? 0, 'infante', 'infantes')].join(' · ');

/** Lo liquidado o rendido sigue en el historial aunque la reserva se haya cerrado después: se avisa. */
const CERRADA: Record<string, string> = { refunded: 'Reintegrada', cancelled: 'Cancelada', expired: 'Caducada', failed: 'Fallida' };

// Una orden rendida o cerrada pasa al Archivo: el enlace va a la pantalla donde está.
const orderPath = (o: SellerAccountOrder) =>
  (o.archived ? `/seller/archivo?order=${o.public_id}` : `/seller/ventas?highlight=${o.public_id}`);

/** Reservas incluidas en una fila del historial. */
function RowOrders({ d, concept }: Readonly<{ d: DetailState | undefined; concept: Row['concept'] }>) {
  if (!d || d.loading) return <div className="h-16 rounded-xl bg-ink-soft/60 animate-pulse" />;
  if (d.error) return <p role="alert" className="text-sm text-bordeaux-light py-2">{d.error}</p>;
  if (!d.orders?.length) return <p className="text-sm text-cream/40 py-2">No se encontraron reservas para este movimiento.</p>;
  return (
    <div className="space-y-2">
      <p className="text-[10px] uppercase tracking-widest text-cream/40">Reservas incluidas ({d.orders.length})</p>
      {d.orders.map((o) => (
        <div key={o.public_id} className="rounded-xl border border-gold/15 bg-ink/30 p-3 md:p-4">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 text-xs">
              <p className="text-sm text-cream/90 break-words">
                <span className="font-mono text-gold-soft">{numeroReserva(o.order_number, o.public_id)}</span> {o.customer_name}
                {CERRADA[o.status] && <span className="ml-2 rounded-full border border-cream/20 px-2 py-0.5 text-[10px] text-cream/60">{CERRADA[o.status]}</span>}
              </p>
              <p className="mt-0.5 text-cream/60">{o.product_name} · {o.option_name}</p>
            </div>
            <div className="shrink-0 text-right">
              <p className="font-mono text-sm text-gold whitespace-nowrap">{ars(o.amount_ars)}</p>
              <p className="text-[10px] text-cream/45">{concept === 'rendicion' ? 'neto' : 'incentivo'}</p>
            </div>
          </div>
          <div className="mt-3 grid gap-x-8 gap-y-1.5 border-t border-gold/10 pt-3 md:grid-cols-2">
            <DetailRow label="Fecha del show">{fechaCorta(o.service_date)}</DetailRow>
            <DetailRow label="Pasajeros">{pax(o)}</DetailRow>
            <DetailRow label="Reservada">{fechaCorta(diaBA(o.created_at))}</DetailRow>
            {o.paid_at && <DetailRow label={o.payment_method === 'cash' ? 'Cobrada' : 'Pagada'}>{fechaCorta(diaBA(o.paid_at))}</DetailRow>}
            <DetailRow label="Pago">{paymentLabel(o.payment_method)}</DetailRow>
            <DetailRow label={o.payment_method === 'cash' ? 'Precio sugerido' : 'Total pagado'}>{ars(o.total_ars)}</DetailRow>
            {(o.transfer_qty ?? 0) > 0 && <DetailRow label="Traslado">{o.transfer_hotel ?? 'Sí'}{o.transfer_room ? ` · hab. ${o.transfer_room}` : ''}</DetailRow>}
            {o.customer_nationality && <DetailRow label="Nacionalidad">{o.customer_nationality}</DetailRow>}
            {o.customer_phone && <DetailRow label="Teléfono">{o.customer_phone}</DetailRow>}
            {o.seller_member_name && <DetailRow label="La cargó">{o.seller_member_name}</DetailRow>}
          </div>
          <Link to={orderPath(o)} aria-label={`Ver la orden ${numeroReserva(o.order_number, o.public_id)}`} className="btn-ghost mt-3 w-full !py-2 text-xs sm:w-auto sm:!px-4">
            Ver la orden <ArrowRight className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
          </Link>
        </div>
      ))}
    </div>
  );
}

export default function SellerAccount() {
  const { me } = useSellerAuth();
  const [account, setAccount] = useState<Account | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [detail, setDetail] = useState<Record<string, DetailState>>({});
  const [page, setPage] = useState(0);

  const load = useCallback(() => {
    sellerApi.account()
      .then((a) => { setAccount(a); setDetail({}); setExpanded(null); setError(null); })
      .catch((err) => setError((err as SellerApiError).message));
  }, []);
  useEffect(load, [load]);

  // En vivo: una venta, una liquidación o una rendición cambian estos números sin recargar a mano.
  useEffect(() => {
    window.addEventListener(SELLER_NOTIFICATION_EVENT, load);
    return () => window.removeEventListener(SELLER_NOTIFICATION_EVENT, load);
  }, [load]);

  if (!me) return null;

  const rows: Row[] = account ? [
    // Lo que falta liquidar todavía no tiene fecha: va primero, en una sola fila.
    ...(account.pending.orders_count > 0 ? [{ ...account.pending, key: 'a-cobrar', concept: 'incentivo' as const, date: null }] : []),
    ...account.entries.map((e) => ({ ...e, key: `${e.concept}-${e.date}` })),
  ] : [];
  const totalPages = Math.ceil(rows.length / PAGE_SIZE);
  const visible = rows.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
  const netToSettle = me.net_pending_settlement_ars ?? 0;
  const cash = showsCash(me.is_permanent, netToSettle);
  const thisMonth = monthName(new Date().toLocaleDateString('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' }));

  const toggle = (r: Row) => {
    if (expanded === r.key) { setExpanded(null); return; }
    setExpanded(r.key);
    revealCard(r.key);
    if (detail[r.key]?.orders) return;
    const set = (d: DetailState) => setDetail((prev) => ({ ...prev, [r.key]: d }));
    set({ loading: true, orders: null, error: null });
    sellerApi.accountOrders(r.concept, r.date)
      .then((orders) => set({ loading: false, orders, error: null }))
      .catch((err) => set({ loading: false, orders: null, error: (err as SellerApiError).message }));
  };

  return (
    <div className="p-4 md:p-8 max-w-5xl">
      <header className="mb-3 md:mb-5">
        <h1 className="font-display text-[1.65rem] md:text-4xl text-cream">Mi cuenta</h1>
        <RotatingSubtitle
          lines={[
            cash ? 'Lo que te corresponde cobrar y lo que tenés que rendir' : 'Lo que te corresponde cobrar y lo que ya cobraste',
            'Online (tarjeta y PIX): nosotros cobramos y te liquidamos tu incentivo',
            ...(cash ? ['Efectivo: vos cobrás todo, te quedás tu ganancia y nos rendís el neto'] : []),
            'El incentivo online se calcula solo sobre el servicio, sin el traslado',
            'Cada liquidación te llega por mail y como aviso en el portal',
          ]}
        />
      </header>

      {error && (
        <div role="alert" className="rounded-xl border border-bordeaux-light/40 bg-bordeaux-deep/20 p-3 text-sm text-cream/90 mb-4">{error}</div>
      )}

      <section className="grid sm:grid-cols-2 gap-2.5 md:gap-3 mb-4 md:mb-6">
        {account ? (
          <>
            <StatCard alwaysSub icon={Hourglass} label="A cobrar" value={ars(account.pending.total_ars)} sub={account.pending.orders_count > 0 ? 'incentivos pendientes de pago' : 'al día'} />
            <StatCard alwaysSub icon={BadgeCheck} label="Cobrado" value={ars(account.paid_month_ars)} sub={`pagado en ${thisMonth} · ${ars(account.paid_total_ars)} en total`} />
          </>
        ) : !error && ['a', 'b'].map((k) => <div key={k} className="h-[104px] rounded-2xl bg-ink-soft/60 animate-pulse" />)}
        {cash && (
          <div className="sm:col-span-2">
            <StatCard alwaysSub icon={HandCoins} label="A rendir" value={ars(netToSettle)} sub={netToSettle > 0 ? 'neto de tus reservas en efectivo' : 'al día'} />
          </div>
        )}
      </section>

      <section className="rounded-2xl border border-gold/15 bg-ink-soft/30 overflow-hidden">
        <h2 className="px-4 md:px-5 pt-4 pb-3 font-display text-xl md:text-2xl text-gold">Historial de liquidaciones</h2>
        {!account && !error && <div className="mx-4 mb-4 h-24 rounded-xl bg-ink-soft/60 animate-pulse" />}
        {account && rows.length === 0 && (
          <div className="flex flex-col items-center gap-3 px-6 pb-8 pt-2 text-center text-sm text-cream/50">
            <IconBox icon={Wallet} />
            Todavía no hay movimientos. Acá vas a ver cada incentivo que te paguemos{cash ? ' y cada rendición que recibamos' : ''}.
          </div>
        )}

        {rows.length > 0 && (
          <>
            {/* Celular y tablet (con el menú lateral la tabla no entra): una tarjeta por movimiento */}
            <div className="lg:hidden divide-y divide-gold/10 border-t border-gold/10">
              {visible.map((r) => {
                const isOpen = expanded === r.key;
                return (
                  <div key={r.key} data-reveal={r.key} className={isOpen ? 'bg-gold/5' : ''}>
                    <button type="button" aria-expanded={isOpen} onClick={() => toggle(r)} className="w-full flex items-center gap-3 px-4 py-3.5 text-left">
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-medium text-cream">{conceptLabel(r)}{r.date && <span className="font-normal text-cream/50"> · {fechaCorta(r.date)}</span>}</p>
                        <p className="mt-0.5 text-xs text-cream/55">{detailLabel(r)}</p>
                      </div>
                      <div className="shrink-0 text-right">
                        <p className="mb-1 font-mono text-sm text-cream whitespace-nowrap">{ars(r.total_ars)}</p>
                        <StatusPill r={r} />
                      </div>
                      <ChevronRight aria-hidden className={`h-4 w-4 shrink-0 text-gold/60 transition-transform ${isOpen ? 'rotate-90' : ''}`} strokeWidth={2} />
                    </button>
                    {isOpen && <Collapse className="px-4 pb-4"><RowOrders d={detail[r.key]} concept={r.concept} /></Collapse>}
                  </div>
                );
              })}
            </div>

            {/* Computadora: tabla */}
            <table className="hidden lg:table w-full text-sm">
              <thead>
                <tr className="border-y border-gold/15 text-cream/55 text-[11px] font-medium uppercase tracking-wider">
                  <th className="text-left px-5 py-3">Fecha</th>
                  <th className="text-left px-4 py-3">Concepto</th>
                  <th className="text-left px-4 py-3">Detalle</th>
                  <th className="text-right px-4 py-3">Monto</th>
                  <th className="text-right px-4 py-3">Estado</th>
                  <th className="w-10 px-3 py-3" />
                </tr>
              </thead>
              <tbody>
                {visible.map((r) => {
                  const isOpen = expanded === r.key;
                  return (
                    <Fragment key={r.key}>
                      <tr data-reveal={r.key} onClick={() => toggle(r)} className={`border-b border-gold/5 cursor-pointer transition ${isOpen ? 'bg-gold/5' : 'hover:bg-ink-soft/40'}`}>
                        <td className="px-5 py-3 text-cream whitespace-nowrap">{r.date ? fechaCorta(r.date) : <span className="text-cream/45">Sin liquidar</span>}</td>
                        <td className="px-4 py-3 text-cream">{conceptLabel(r)}</td>
                        <td className="px-4 py-3 text-cream/70">{detailLabel(r)}</td>
                        <td className="px-4 py-3 text-right font-mono text-cream whitespace-nowrap">{ars(r.total_ars)}</td>
                        <td className="px-4 py-3 text-right"><StatusPill r={r} /></td>
                        <td className="px-3 py-3">
                          <button type="button" aria-expanded={isOpen} aria-label="Ver las reservas incluidas" onClick={(e) => { e.stopPropagation(); toggle(r); }} className="block text-gold/60 hover:text-gold">
                            <ChevronRight aria-hidden className={`h-4 w-4 transition-transform ${isOpen ? 'rotate-90' : ''}`} strokeWidth={2} />
                          </button>
                        </td>
                      </tr>
                      {isOpen && (
                        <tr className="border-b border-gold/10 bg-ink-soft/20">
                          <td colSpan={6} className="px-5 py-4"><Collapse><RowOrders d={detail[r.key]} concept={r.concept} /></Collapse></td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </>
        )}
      </section>

      <div className="mt-3 flex items-center justify-between gap-4">
        <p className="text-xs text-cream/40">{rows.length > 0 && 'Tocá un movimiento para ver sus reservas'}</p>
        <Pagination page={page} totalPages={totalPages} onChange={(p) => { setPage(p); setExpanded(null); }} />
      </div>
    </div>
  );
}
