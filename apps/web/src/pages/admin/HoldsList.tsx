import RotatingSubtitle from '../../components/ui/RotatingSubtitle';
import { Fragment, useEffect, useState } from 'react';
import { adminApi, type AdminHoldRow } from '../../lib/adminApi';
import DetailRow from '../../components/DetailRow';
import ExpandToggle from '../../components/ExpandToggle';
import Collapse from '../../components/Collapse';
import { fechaCorta } from '../../lib/formato';
import IconBox from '../../components/ui/IconBox';
import { Hourglass } from 'lucide-react';
import { revealCard } from '../../lib/scrollToTarget';

const POLL_MS = 10_000;

function fmtRemaining(expiresAt: string, now: number): string {
  const secs = Math.max(0, Math.floor((new Date(expiresAt).getTime() - now) / 1000));
  const m = Math.floor(secs / 60);
  const s = secs % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function fmtShortDateTime(iso: string) {
  return new Date(iso).toLocaleString('es-AR', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' });
}

function PaymentMethodBadge({ method }: Readonly<{ method: AdminHoldRow['payment_method'] }>) {
  return (
    <span className={`text-[10px] font-medium px-2 py-0.5 rounded-full border whitespace-nowrap ${
      method === 'pix' ? 'border-[#32BCAD]/40 text-[#5fd9cb] bg-[#32BCAD]/10' : 'border-gold/30 text-gold-soft bg-gold/10'
    }`}>
      {method === 'pix' ? 'PIX' : 'Tarjeta'}
    </span>
  );
}

// Detalle inline del hold — todo lo que ya tenemos del cliente y la reserva, aunque
// todavía no exista una orden real. Solo lectura (no hay acciones posibles sobre un
// hold desde acá, se resuelve solo cuando se paga o vence).
function HoldExtraDetails({ h, twoColumns }: Readonly<{ h: AdminHoldRow; twoColumns?: boolean }>) {
  return (
    <div className={twoColumns ? 'grid sm:grid-cols-2 gap-x-8 gap-y-1.5' : 'space-y-1.5'}>
      {h.customer_phone && <DetailRow label="Teléfono">{h.customer_phone}</DetailRow>}
      {h.customer_nationality && <DetailRow label="Nacionalidad">{h.customer_nationality}</DetailRow>}
      {h.customer_dni && <DetailRow label="DNI/Pasaporte">{h.customer_dni}</DetailRow>}
      <DetailRow label="Pasajeros">{h.adults} ad.{h.children ? ` · ${h.children} men.` : ''}{h.infants ? ` · ${h.infants} inf.` : ''}</DetailRow>
      {h.transfer_qty > 0 && (
        <DetailRow label="Traslado">
          {h.transfer_qty >= h.adults + h.children ? 'Todos' : `${h.transfer_qty} de ${h.adults + h.children}`}
          {h.transfer_hotel ? ` · ${h.transfer_hotel}` : ''}{h.transfer_room ? ` · Hab. ${h.transfer_room}` : ''}
        </DetailRow>
      )}
      <DetailRow label="Tasa de cambio">{h.exchange_rate_used}</DetailRow>
      {h.ref_code && <DetailRow label="Recomendador">{h.ref_code}</DetailRow>}
      {(h.utm_source || h.utm_medium || h.utm_campaign) && (
        <DetailRow label="UTM">{[h.utm_source, h.utm_medium, h.utm_campaign].filter(Boolean).join(' / ')}</DetailRow>
      )}
      {h.payment_method === 'mercadopago' && h.mp_preference_id && (
        <DetailRow label="Preference ID"><span className="font-mono">{h.mp_preference_id}</span></DetailRow>
      )}
      {h.payment_method === 'mercadopago' && h.mp_init_point && (
        <DetailRow label="Link de pago">
          <a href={h.mp_init_point} target="_blank" rel="noopener noreferrer" className="text-gold-soft hover:text-gold underline underline-offset-2">
            Abrir
          </a>
        </DetailRow>
      )}
      {h.payment_method === 'pix' && h.nautt_order_uuid && (
        <DetailRow label="Nautt order"><span className="font-mono">{h.nautt_order_uuid}</span></DetailRow>
      )}
      {h.payment_method === 'pix' && h.pix_fiat_amount_brl != null && (
        <DetailRow label="Monto BRL">R$ {h.pix_fiat_amount_brl.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}</DetailRow>
      )}
      <DetailRow label="Creado">{fmtShortDateTime(h.created_at)}</DetailRow>
      <DetailRow label="Referencia"><span className="font-mono">{h.id.slice(0, 12).toUpperCase()}</span></DetailRow>
    </div>
  );
}

export default function HoldsList() {
  const [holds, setHolds] = useState<AdminHoldRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [expandedRow, setExpandedRow] = useState<string | null>(null);

  const load = () => {
    adminApi.holds.list()
      .then(setHolds)
      .catch((err) => setError((err as Error).message));
  };

  useEffect(() => {
    load();
    const poll = setInterval(load, POLL_MS);
    return () => clearInterval(poll);
  }, []);

  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(tick);
  }, []);

  return (
    <div className="p-4 md:p-8 max-w-6xl">
      <header className="mb-2 md:mb-3">
        <p className="text-xs uppercase tracking-[0.3em] text-gold-soft">Checkout público</p>
        <h1 className="mt-1 font-display text-[1.65rem] md:text-4xl text-cream">Cupos en espera</h1>
        <RotatingSubtitle
          lines={[
            "Checkouts con tarjeta o PIX en curso, con el cupo congelado hasta que se confirme el pago o venza el link/QR. Se actualiza solo cada 10s.",
            "Duran lo que dura el link o el QR: unos 30 minutos. Si vencen, liberan el lugar",
            "Si un pago se aprueba después de vencer su cupo, la orden se crea igual y te llega una alerta [URGENTE]",
            "Si el cliente vuelve a intentar pagar, el lugar se reserva de nuevo solo si sigue libre",
          ]}
        />
      </header>

      {error && (
        <div role="alert" className="rounded-xl border border-bordeaux-light/40 bg-bordeaux-deep/20 p-3 text-sm text-cream/90 mb-4">{error}</div>
      )}

      {!holds && !error && (
        <div className="space-y-3">
          {['sk-a', 'sk-b'].map((k) => (
            <div key={k} className="h-16 rounded-2xl bg-ink-soft/60 animate-pulse" />
          ))}
        </div>
      )}

      {holds && holds.length === 0 && (
        <div className="flex flex-col items-center gap-3 rounded-2xl border border-gold/15 bg-ink-soft/30 p-8 text-center text-sm text-cream/55">
          <IconBox icon={Hourglass} />
          No hay cupos congelados en este momento.
        </div>
      )}

      {holds && holds.length > 0 && (
        <>
          {/* Mobile: cards */}
          <div className="xl:hidden space-y-3">
            {holds.map((h) => {
              const expanded = expandedRow === h.id;
              return (
                <div key={h.id} data-reveal={h.id} className="rounded-2xl border border-gold/15 bg-ink-soft/40 overflow-hidden shadow-md shadow-black/20">
                  <div className="p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-cream text-sm font-medium truncate">{h.product_name}</p>
                        <p className="text-xs text-cream/50 truncate">{h.option_name}</p>
                      </div>
                      <PaymentMethodBadge method={h.payment_method} />
                    </div>
                    <div className="mt-2 flex items-center gap-3 text-xs text-cream/50 flex-wrap">
                      <span>{fechaCorta(h.service_date)}</span>
                      <span>·</span>
                      <span>{h.pax} pax</span>
                      <span>·</span>
                      <span>USD {h.total_usd}</span>
                    </div>
                    <p className="mt-1 text-xs text-cream/40 truncate">{h.customer_name} · {h.customer_email}</p>
                    <div className="mt-2 flex items-center justify-between">
                      <span className="font-mono text-sm text-gold">{fmtRemaining(h.expires_at, now)}</span>
                      <ExpandToggle open={expanded} onClick={() => { setExpandedRow(expanded ? null : h.id); if (!expanded) revealCard(h.id); }} />
                    </div>
                  </div>
                  {expanded && (
                    <Collapse className="border-t border-gold/10 px-4 py-3 bg-ink-soft/20">
                      <p className="text-[10px] md:text-xs uppercase tracking-wider text-gold-soft mb-2">Detalle</p>
                      <HoldExtraDetails h={h} />
                    </Collapse>
                  )}
                </div>
              );
            })}
          </div>

          {/* Desktop: tabla */}
          <div className="hidden xl:block rounded-2xl border border-gold/15 overflow-hidden bg-ink-soft/20 shadow-lg shadow-black/20">
            <table className="w-full text-sm table-fixed break-words"><colgroup><col style={{ width: '15%' }} /><col style={{ width: '19%' }} /><col style={{ width: '9%' }} /><col style={{ width: '5%' }} /><col style={{ width: '9%' }} /><col style={{ width: '11%' }} /><col style={{ width: '14%' }} /><col style={{ width: '9%' }} /><col style={{ width: '9%' }} /></colgroup>
              <thead className="bg-ink-soft/60 text-cream/60 text-[11px] font-medium uppercase tracking-wider border-b border-gold/15">
                <tr>
                  <th className="text-left py-2.5 px-3">Cliente</th>
                  <th className="text-left py-2.5 px-3">Show / Opción</th>
                  <th className="text-left py-2.5 px-3">Fecha</th>
                  <th className="text-right py-2.5 px-3">Pax</th>
                  <th className="text-left py-2.5 px-3">Medio</th>
                  <th className="text-right py-2.5 px-3">Total</th>
                  <th className="text-left py-2.5 px-3">Recomendador</th>
                  <th className="text-right py-2.5 px-3">Vence en</th>
                  <th className="text-right py-2.5 px-3" />
                </tr>
              </thead>
              <tbody>
                {holds.map((h) => {
                  const expanded = expandedRow === h.id;
                  return (
                    <Fragment key={h.id}>
                      <tr data-reveal={h.id} className="border-t border-gold/5 hover:bg-gold/5">
                        <td className="py-2.5 px-3 text-xs">
                          <p className="text-cream">{h.customer_name}</p>
                          <p className="text-cream/40">{h.customer_email}</p>
                        </td>
                        <td className="py-2.5 px-3 text-xs">
                          <p className="text-cream">{h.product_name}</p>
                          <p className="text-cream/40">{h.option_name}</p>
                        </td>
                        <td className="py-2.5 px-3 text-cream/70 text-xs">{fechaCorta(h.service_date)}</td>
                        <td className="py-2.5 px-3 text-right text-cream/70 tabular-nums text-xs">{h.pax}</td>
                        <td className="py-2.5 px-3"><PaymentMethodBadge method={h.payment_method} /></td>
                        <td className="py-2.5 px-3 text-right text-cream/80 tabular-nums text-xs">
                          USD {h.total_usd} · ARS {Math.round(h.total_ars).toLocaleString('es-AR')}
                        </td>
                        <td className="py-2.5 px-3 text-cream/50 text-xs font-mono">{h.ref_code ?? '—'}</td>
                        <td className="py-2.5 px-3 text-right font-mono text-gold tabular-nums text-sm">
                          {fmtRemaining(h.expires_at, now)}
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          <ExpandToggle open={expanded} onClick={() => { setExpandedRow(expanded ? null : h.id); if (!expanded) revealCard(h.id); }} />
                        </td>
                      </tr>
                      {expanded && (
                        <tr className="border-t border-gold/5 bg-ink-soft/20">
                          <td colSpan={9} className="px-6 py-2.5">
                            <p className="text-[10px] md:text-xs uppercase tracking-wider text-gold-soft mb-2">Detalle</p>
                            <Collapse className="max-w-xl">
                              <HoldExtraDetails h={h} twoColumns />
                            </Collapse>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>

          <p className="mt-3 text-xs text-cream/30 text-right">
            {holds.length} cupo{holds.length === 1 ? '' : 's'} congelado{holds.length === 1 ? '' : 's'}
          </p>
        </>
      )}
    </div>
  );
}
