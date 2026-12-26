import { eventDisplay, type EventTone, type OrderEvent } from '../lib/orderEvents';
import { ars, usd } from '../lib/formato';

interface HistoryItem {
  id: number;
  created_at: string;
  label: string;
  tone: EventTone;
  detail: string | null;
  highlight: boolean;
  breakdown: Breakdown | null;
  breakdownTitle: string;
}

// Desglose que arma el servidor (api/src/services/eventBreakdownLogic.ts): qué se cobró o devolvió por cada cosa.
interface BreakdownLine { key: 'adults' | 'children' | 'infants' | 'transfer'; qty: number | null; unit_usd: number | null; total_usd: number; note?: string }
interface Breakdown {
  kind: 'original' | 'charge' | 'refund'; lines: BreakdownLine[]; total_usd: number; total_ars: number | null;
  after?: { adults: number; children: number; infants: number; transfer_qty: number };
}

function readBreakdown(payload: Record<string, unknown> | null | undefined): Breakdown | null {
  const b = payload?.breakdown as Breakdown | undefined;
  return b && Array.isArray(b.lines) ? b : null;
}

function fmtUsd(n: number): string {
  return `${usd(Number(n))}`;
}

const PAX_WORDS: Record<'adults' | 'children' | 'infants', [string, string]> = {
  adults: ['adulto', 'adultos'], children: ['menor', 'menores'], infants: ['infante', 'infantes'],
};

function lineLabel(l: BreakdownLine): string {
  if (l.key === 'transfer') {
    return l.qty ? `Traslado · ${l.qty} ${l.qty === 1 ? 'pasajero' : 'pasajeros'}` : 'Traslado';
  }
  const [one, many] = PAX_WORDS[l.key];
  return `${l.qty} ${l.qty === 1 ? one : many}`;
}

function breakdownTitle(type: string, b: Breakdown): string {
  if (b.kind === 'original') return 'Qué incluía la reserva original';
  if (type === 'addon_cash_created' || type === 'addon_link_created') return 'A cobrar por esta ampliación';
  if (b.kind === 'refund') return b.total_usd > 0 ? 'Qué se devolvió' : 'Qué se quitó (sin devolución)';
  return 'Qué se cobró';
}

// "Quedó en: 3 adultos · 1 infante · traslado para 3" — cómo terminó la reserva después de este movimiento.
function afterText(a: NonNullable<Breakdown['after']>): string {
  const parts: string[] = [];
  const add = (n: number, one: string, many: string) => { if (n > 0) parts.push(`${n} ${n === 1 ? one : many}`); };
  add(a.adults, 'adulto', 'adultos'); add(a.children, 'menor', 'menores'); add(a.infants, 'infante', 'infantes');
  parts.push(a.transfer_qty > 0 ? `traslado para ${a.transfer_qty}` : 'sin traslado');
  return parts.join(' · ');
}

function BreakdownBlock({ title, b }: Readonly<{ title: string; b: Breakdown }>) {
  return (
    <div className="mt-2 rounded-lg border border-gold/15 bg-ink/40 px-3 py-2 md:max-w-md">
      <p className="mb-1 text-[10px] md:text-[11px] uppercase tracking-wider text-gold-soft">{title}</p>
      <ul className="space-y-1">
        {b.lines.map((l) => (
          <li key={l.key} className="flex items-baseline justify-between gap-3 text-xs md:text-[13px]">
            <span className="min-w-0 text-cream/75 md:text-cream/85">
              {lineLabel(l)}
              {l.unit_usd != null && l.unit_usd > 0 && l.qty ? <span className="text-cream/45"> × {fmtUsd(l.unit_usd)}</span> : null}
              {l.note && <span className="block text-[11px] text-cream/45">{l.note}</span>}
            </span>
            <span className={`shrink-0 font-mono ${l.total_usd > 0 ? 'text-cream' : 'text-emerald-400/90'}`}>
              {l.total_usd > 0 ? fmtUsd(l.total_usd) : 'sin costo'}
            </span>
          </li>
        ))}
      </ul>
      <div className="mt-1.5 flex items-baseline justify-between gap-3 border-t border-gold/15 pt-1.5 text-xs md:text-[13px]">
        <span className="font-semibold text-cream">{b.kind === 'original' ? 'Total de la reserva' : 'Total'}</span>
        <span className="font-mono font-semibold text-gold">
          {fmtUsd(b.total_usd)}
          {b.total_ars != null && b.total_ars > 0 && <span className="ml-1.5 text-cream/60 font-normal"> · {fmtArs(b.total_ars)}</span>}
        </span>
      </div>
      {b.after && (
        <p className="mt-1.5 text-[11px] md:text-xs text-cream/60">
          <span className="text-cream/45">Quedó en:</span> {afterText(b.after)}
        </p>
      )}
    </div>
  );
}

const TONE_DOT: Record<string, string> = {
  good: 'bg-emerald-400',
  bad: 'bg-bordeaux-light',
  warn: 'bg-amber-400',
  neutral: 'bg-gold/60',
};

function fmt(iso: string) {
  return new Date(iso).toLocaleString('es-AR', {
    day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
  });
}

function fmtShortDate(iso: string): string {
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${String(y).slice(2)}`;
}

function fmtArs(n: unknown): string {
  return `${ars(Number(n))}`;
}

function paxLabel(adults: unknown, children: unknown, infants: unknown = 0): string {
  const parts = [`${Number(adults)} ad`];
  if (Number(children) > 0) parts.push(`${Number(children)} men`);
  if (Number(infants) > 0) parts.push(`${Number(infants)} inf`);
  return parts.join(' · ');
}

// Lo que sumó una ampliación (solo las categorías que cambiaron).
function addedPax(payload: Record<string, unknown>, adultsKey = 'extra_adults', childrenKey = 'extra_children'): string[] {
  const a = Number(payload.extra_adults ?? payload[adultsKey] ?? 0);
  const c = Number(payload.extra_children ?? payload[childrenKey] ?? 0);
  const i = Number(payload.extra_infants ?? 0);
  return [a > 0 ? `+${a} ad` : '', c > 0 ? `+${c} men` : '', i > 0 ? `+${i} inf` : ''].filter(Boolean);
}

function detailFreeIncrease(payload: Record<string, unknown>): string | null {
  const parts: string[] = [];
  const infants = Number(payload.new_infants ?? 0) - Number(payload.orig_infants ?? 0);
  if (infants > 0) parts.push(`+${infants} inf`);
  if (Number(payload.new_transfer_qty ?? 0) > Number(payload.orig_transfer_qty ?? 0)) parts.push('traslado activado');
  return parts.length > 0 ? `${parts.join(' · ')} · sin costo` : null;
}

// Extrae un string seguro de un valor desconocido del payload
function strVal(v: unknown): string | null {
  return typeof v === 'string' && v.trim() ? v : null;
}

// Quién hizo el movimiento: prioriza el nombre puntual del sub-vendedor
// (guardado en el evento cuando se identificó con su propio PIN) — solo cuando
// no hay nombre (autorizado con el PIN de administrador, que no es de una
// persona en particular) cae al rol genérico.
function actorLabel(payload: Record<string, unknown>): string | null {
  const name = strVal(payload.seller_member_name);
  if (name) return name;
  if (payload.actor === 'admin') return 'administrador';
  if (payload.actor === 'seller') return 'recomendador';
  return null;
}

// Sufijo de actor para eventos de modificación
function actorSuffix(payload: Record<string, unknown>): string {
  const label = actorLabel(payload);
  return label ? ` (${label})` : '';
}

// Prefijo de actor para eventos de cancelación
function actorPrefix(payload: Record<string, unknown>): string {
  const label = actorLabel(payload);
  return label ? `Por ${label}` : '';
}

function detailRescheduled(payload: Record<string, unknown>): string {
  const prevRaw = strVal(payload.prev_date);
  const nextRaw = strVal(payload.new_date);
  const prev = prevRaw ? fmtShortDate(prevRaw) : '?';
  const next = nextRaw ? fmtShortDate(nextRaw) : '?';
  const actor = actorSuffix(payload);
  const rawReason = strVal(payload.reason);
  const reason = rawReason ? ` · "${rawReason}"` : '';
  return `${prev} → ${next}${actor}${reason}`;
}

function detailModified(payload: Record<string, unknown>): string | null {
  const parts: string[] = [];
  if (payload.new_adults != null) parts.push(paxLabel(payload.new_adults, payload.new_children, payload.new_infants));
  if (payload.new_transfer_qty === 0) parts.push('sin traslado');
  if (Number(payload.refund_ars) > 0) parts.push(`devuelto ${fmtArs(payload.refund_ars)}`);
  const actor = actorSuffix(payload);
  if (parts.length > 0) return `${parts.join(' · ')}${actor}`;
  return actor.trim() || null;
}

function detailCancelled(payload: Record<string, unknown>): string | null {
  const actor = actorPrefix(payload);
  const rawReason = strVal(payload.reason);
  const reason = rawReason ? `"${rawReason}"` : '';
  const parts = [actor, reason].filter(Boolean);
  return parts.length > 0 ? parts.join(' · ') : null;
}

function detailRefund(payload: Record<string, unknown>, partial: boolean): string | null {
  const parts: string[] = [];
  const prefix = partial ? 'Parcial ' : '';
  if (payload.amount_ars != null) {
    parts.push(`${prefix}${fmtArs(payload.amount_ars)}`);
  } else if (payload.amount_usd != null) {
    parts.push(`${prefix}${usd(Number(payload.amount_usd))}`);
  }
  const rawReason = strVal(payload.reason);
  if (rawReason) parts.push(`"${rawReason}"`);
  return parts.length > 0 ? parts.join(' · ') : null;
}

function detailAddonCreated(payload: Record<string, unknown>): string | null {
  const parts = addedPax(payload);
  const actor = actorSuffix(payload);
  if (parts.length > 0) return `${parts.join(' · ')}${actor}`;
  return actor.trim() || null;
}

function detailAttributionSetByAdmin(payload: Record<string, unknown>): string | null {
  const name = strVal(payload.seller_member_name);
  return name ? `Asignada a ${name}` : 'Atribución removida';
}

function detailCreatedByAdmin(payload: Record<string, unknown>): string | null {
  const adminEmail = strVal(payload.admin_email);
  const sellerName = strVal(payload.seller_name);
  const sellerCode = strVal(payload.seller_code);
  const parts: string[] = [];
  if (adminEmail) parts.push(`por ${adminEmail}`);
  if (sellerName) parts.push(`a nombre de ${sellerName}${sellerCode ? ` (${sellerCode})` : ''}`);
  return parts.length > 0 ? parts.join(' · ') : null;
}

function detailAddonCollected(payload: Record<string, unknown>): string | null {
  const parts = addedPax(payload, 'new_adults', 'new_children');
  if (payload.charge_ars != null) parts.push(`cobrado ${fmtArs(payload.charge_ars)}`);
  const actor = actorSuffix(payload);
  if (parts.length > 0) return `${parts.join(' · ')}${actor}`;
  return actor.trim() || null;
}

function detailCashCollected(payload: Record<string, unknown>): string | null {
  const currency = strVal(payload.currency);
  const actor = actorSuffix(payload);
  const parts: string[] = [];
  if (currency) parts.push(`en ${currency}`);
  if (parts.length > 0) return `${parts.join(' · ')}${actor}`;
  return actor.trim() || null;
}

function detailAttributionSetByMember(payload: Record<string, unknown>): string | null {
  const name = strVal(payload.seller_member_name);
  return name ? `Autoasignada por ${name}` : null;
}

function detailTransferHotelUpdated(payload: Record<string, unknown>): string | null {
  const origHotel = strVal(payload.orig_hotel);
  const newHotel = strVal(payload.hotel) ?? '?';
  const origRoom = strVal(payload.orig_room);
  const newRoom = strVal(payload.room);
  const from = origHotel ? `${origHotel}${origRoom ? ` (Hab. ${origRoom})` : ''}` : 'sin hotel';
  const to = `${newHotel}${newRoom ? ` (Hab. ${newRoom})` : ''}`;
  const actor = actorSuffix(payload);
  return `${from} → ${to}${actor}`;
}

const EMAIL_TO: Record<string, string> = { CLIENTE: 'Al cliente', VENDEDOR: 'Al recomendador', ADMIN: 'Al admin' };

function detailEmail(payload: Record<string, unknown>): string | null {
  const to = EMAIL_TO[String(payload.audience)] ?? 'Mail';
  const subject = strVal(payload.subject);
  const error = strVal(payload.error);
  return [`${to}${subject ? ` · ${subject}` : ''}`, error ? `Motivo: ${error}` : ''].filter(Boolean).join(' · ');
}

function eventDetail(type: string, payload: Record<string, unknown> | null | undefined): string | null {
  if (!payload) return null;
  if (type.startsWith('email_') && type !== 'email_webhook_unauthenticated') return detailEmail(payload);
  if (type === 'order_rescheduled') return detailRescheduled(payload);
  if (type === 'transfer_hotel_updated') return detailTransferHotelUpdated(payload);
  if (type === 'order_modified') return detailModified(payload);
  if (type === 'order_cancelled') return detailCancelled(payload);
  if (type === 'refund_processed') return detailRefund(payload, false);
  if (type === 'refund_partial_processed') return detailRefund(payload, true);
  if (type === 'addon_cash_created' || type === 'addon_link_created') return detailAddonCreated(payload);
  if (type === 'order_increased_free') return detailFreeIncrease(payload);
  if (type === 'addon_cancelled') return actorLabel(payload) ? `Por ${actorLabel(payload)}` : null;
  if (type === 'cash_order_created_by_admin' || type === 'preference_created_by_admin') return detailCreatedByAdmin(payload);
  if (type === 'attribution_set_by_admin') return detailAttributionSetByAdmin(payload);
  if (type === 'attribution_set_by_member') return detailAttributionSetByMember(payload);
  if (type === 'cash_collected_by_seller' || type === 'cash_collected_by_admin') return detailCashCollected(payload);
  if (type === 'addon_cash_collected' || type === 'addon_paid' || type === 'order_increased_cash') {
    return detailAddonCollected(payload);
  }
  return null;
}

export default function OrderHistory({ events }: Readonly<{ events: OrderEvent[] }>) {
  const typeOfId = new Map(events.map((e) => [e.id, e.event_type]));
  const items = [...events]
    .reverse()
    .map((e): HistoryItem | null => {
      const d = eventDisplay(e.event_type);
      return d ? {
        id: e.id,
        created_at: e.created_at,
        label: d.label,
        tone: d.tone,
        detail: eventDetail(e.event_type, e.payload),
        highlight: e.event_type === 'order_rescheduled' || ['email_failed', 'email_bounced', 'email_complained'].includes(e.event_type),
        breakdown: readBreakdown(e.payload),
        breakdownTitle: '',
      } : null;
    })
    .filter((x): x is HistoryItem => x !== null)
    .map((it) => (it.breakdown ? { ...it, breakdownTitle: breakdownTitle(typeOfId.get(it.id) ?? '', it.breakdown) } : it));

  if (items.length === 0) {
    return <p className="text-sm text-cream/40">Sin eventos registrados todavía.</p>;
  }

  return (
    <ol className="space-y-2">
      {items.map((it) => (
        <li
          key={it.id}
          className={it.highlight ? 'flex gap-3 rounded-lg border border-amber-500/30 bg-amber-950/20 px-3 py-2.5 -mx-3' : 'flex gap-3'}
        >
          <span className={`mt-1.5 h-2 w-2 rounded-full shrink-0 ${TONE_DOT[it.tone] ?? TONE_DOT.neutral}`} />
          <div className="min-w-0 flex-1">
            <p className={`text-sm md:text-[15px] ${it.highlight ? 'text-amber-300 font-medium' : 'text-cream/90 md:text-cream'}`}>
              {it.label}
            </p>
            {it.detail && (
              <p className={`text-xs md:text-[13px] mt-0.5 ${it.highlight ? 'text-amber-400/80' : 'text-cream/60 md:text-cream/75'}`}>
                {it.detail}
              </p>
            )}
            {it.breakdown && <BreakdownBlock title={it.breakdownTitle} b={it.breakdown} />}
            <p className="text-xs md:text-[13px] text-cream/35 md:text-cream/55 mt-0.5">{fmt(it.created_at)}</p>
          </div>
        </li>
      ))}
    </ol>
  );
}
