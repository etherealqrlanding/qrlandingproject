import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { sellerApi, SellerApiError, type SellerBookingInput, type SellerBookingResult, type SellerMember } from '../../lib/sellerApi';
import type { ProductDetail, ProductOption } from '../../types/api';
import BookingForm from '../booking/BookingForm';
import SimpleSelect from '../SimpleSelect';
import { getLastMemberId, setLastMemberId } from '../../lib/lastMember';
import BackClose from '../BackClose';
import { X, Info } from 'lucide-react';
import { numeroReserva } from '../../lib/formato';
import ModalClose from '../ModalClose';

interface Props {
  product: ProductDetail;
  option: ProductOption;
  onClose: () => void;
  isPermanent: boolean;
  cardEnabled: boolean;
  // Modo abierto (sellers.team_pin_required = false): elegir quién cerró la venta
  // sigue siendo posible, pero sin pedir PIN.
  pinRequired: boolean;
  initialDate?: string;
  initialAdults?: number;
  initialChildren?: number;
}

export default function SellerBookingModal({ product, option, onClose, isPermanent, cardEnabled, pinRequired, initialDate, initialAdults, initialChildren }: Props) {
  const navigate = useNavigate();

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<SellerBookingResult | null>(null);

  // Sub-vendedores (ej. conserjes) de mi equipo — el selector solo aparece si tengo
  // alguno cargado, para no meterle un campo de más al 99% de los vendedores que
  // venden solos.
  const [members, setMembers] = useState<SellerMember[]>([]);
  const [memberId, setMemberId] = useState<number | ''>('');
  const [memberPin, setMemberPin] = useState('');

  useEffect(() => {
    sellerApi.members.list().then((list) => {
      const active = list.filter((m) => m.is_active);
      setMembers(active);
      // Modo abierto: precarga el último elegido en este dispositivo, para no
      // tener que volver a buscarlo en el select en cada venta del turno.
      if (!pinRequired) {
        const last = getLastMemberId();
        if (last != null && active.some((m) => m.id === last)) setMemberId(last);
      }
    }).catch(() => {});
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = prev; };
  }, []);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [onClose]);

  const handleValidSubmit = async (payload: SellerBookingInput): Promise<void> => {
    setError(null);
    if (pinRequired && memberId !== '' && !/^\d{4,6}$/.test(memberPin)) {
      setError('Ingresá el PIN de la persona que cerró la venta (4-6 dígitos).');
      return;
    }
    setSubmitting(true);
    try {
      const res = await sellerApi.checkout.create({
        ...payload,
        ...(memberId !== ''
          ? pinRequired
            ? { seller_member_id: memberId, seller_member_pin: memberPin }
            : { seller_member_id: memberId }
          : {}),
      });
      if (!pinRequired) setLastMemberId(memberId === '' ? null : memberId);
      // MP: el vendedor no ve ni reenvía el link — se lo mandamos al pasajero por email.
      setResult(res);
    } catch (err) {
      const message = err instanceof SellerApiError ? err.message : (err as Error).message;
      setError(message);
      setSubmitting(false);
    }
  };

  // ── Pantalla de éxito: MP (avisamos que el email ya salió) o efectivo ────
  if (result) {
    // MP y PIX comparten pantalla: en ambos el pasajero recibe el link de pago por email.
    const isOnline = result.payment_method !== 'cash';

    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-ink/85 backdrop-blur-sm animate-modal-backdrop">
        <BackClose onClose={onClose} />
        <div className="relative w-full max-w-md rounded-2xl bg-ink-soft border border-gold/20 p-8 text-center animate-modal-panel">
          <ModalClose onClose={onClose} />
          <div className="mx-auto mb-4 h-14 w-14 rounded-full bg-gold/10 border border-gold/30 flex items-center justify-center">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" className="text-gold" aria-hidden>
              <path d="M5 13l4 4L19 7" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
            </svg>
          </div>

          {isOnline ? (
            <>
              <h2 className="font-display text-2xl text-cream mb-2">¡Reserva creada!</h2>
              <p className="text-sm text-cream/60 mb-1">
                Reserva <span className="font-mono text-gold-soft">{numeroReserva(result.order_number, result.order_public_id)}</span>
              </p>
              <p className="text-sm text-cream/70 mb-6">
                {result.payment_method === 'pix'
                  ? 'Le enviamos al pasajero por email el link para pagar con PIX (en reales, con QR o clave copia e cola).'
                  : 'Le enviamos el link de pago al pasajero para que pague con su propia cuenta o tarjeta.'}
                {' '}La reserva queda pendiente hasta que complete el pago. Si no le llega, que se contacte con nosotros.
              </p>

              <div className="flex gap-3">
                <button
                  onClick={() => navigate('/seller/ventas')}
                  className="btn-ghost flex-1"
                >
                  Ver mis ventas
                </button>
                <button
                  onClick={onClose}
                  className="btn-ghost flex-1"
                >
                  Nueva reserva
                </button>
              </div>
            </>
          ) : (
            <>
              <h2 className="font-display text-2xl text-cream mb-2">¡Reserva ingresada!</h2>
              <p className="text-sm text-cream/60 mb-1">
                Reserva <span className="font-mono text-gold-soft">{numeroReserva(result.order_number, result.order_public_id)}</span>
              </p>
              <p className="text-sm text-cream/70 mb-6">
                La reserva fue registrada como <strong className="text-cream/90">ingresada manualmente por el recomendador</strong>.
                Le enviamos un email al pasajero (a la casilla que cargaste) con los pasos para pagar. Cuando recibas el dinero,
                <strong className="text-cream/90"> marcá la reserva como cobrada</strong> desde «Ver mis ventas» (o desde el botón del email que te mandamos):
                en ese momento a él le llega su ticket. Tenés 12 horas.
              </p>
              <div className="flex gap-3">
                <button
                  onClick={() => navigate('/seller/ventas')}
                  className="btn-primary flex-1"
                >
                  Ver mis ventas
                </button>
                <button
                  onClick={onClose}
                  className="btn-ghost flex-1"
                >
                  Nueva reserva
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    );
  }

  // ── Formulario ────────────────────────────────────────────
  return (
    <div
      className="fixed inset-0 z-50 overflow-y-auto bg-ink/85 backdrop-blur-sm animate-modal-backdrop"
    >
      <BackClose onClose={onClose} />
      <div className="min-h-full flex items-start justify-center p-3 sm:p-4 py-4 sm:py-8">
        <div className="relative w-full max-w-2xl lg:max-w-5xl rounded-2xl bg-ink-soft border border-gold/20 animate-modal-panel">
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="absolute right-4 top-4 flex h-9 w-9 items-center justify-center rounded-xl border border-cream/15 bg-ink/60 text-cream/70 hover:text-cream active:scale-95 transition"
          >
            <X className="h-4 w-4" strokeWidth={2} aria-hidden />
          </button>

          {/* Header */}
          <div className="p-4 sm:p-7 border-b border-gold/10">
            <p className="text-xs uppercase tracking-[0.3em] text-gold-soft">{product.venue_name}</p>
            <h2 className="mt-2 font-display text-3xl text-cream">{option.name_es}</h2>
          </div>

          <div className="p-4 sm:p-7">
            {members.length > 0 && (
              <div className="mb-5 rounded-xl border border-gold/20 bg-gold/5 p-3 md:p-4">
                <p className="text-xs text-cream/70 mb-1">
                  <strong className="text-cream/90">¿Quién de tu equipo cerró esta venta?</strong> Opcional — dejalo en blanco si la venta es "de la casa".
                </p>
                {pinRequired && (
                  <p className="text-[11px] text-cream/35 mb-2">
                    Si elegís a alguien, va a pedirle su PIN — no es una contraseña, solo confirma que fue esa persona.
                  </p>
                )}
                <div className="flex flex-col sm:flex-row gap-2">
                  <SimpleSelect
                    className="flex-1"
                    value={memberId === '' ? '' : String(memberId)}
                    onChange={(v) => setMemberId(v === '' ? '' : Number(v))}
                    options={[
                      { value: '', label: '— Sin especificar —' },
                      ...members.map((m) => ({ value: String(m.id), label: m.name })),
                    ]}
                  />
                  {pinRequired && memberId !== '' && (
                    <input
                      value={memberPin}
                      onChange={(e) => setMemberPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      placeholder="Su PIN"
                      inputMode="numeric"
                      className="sm:w-32 rounded-xl border border-gold/20 bg-ink/60 px-3 py-2 text-sm font-mono text-cream placeholder:text-cream/25 focus:outline-none focus:border-gold/40"
                    />
                  )}
                </div>
              </div>
            )}
            <BookingForm
              option={option}
              childrenAgeLabel={product.children_age_label}
              infantAgeLabel={product.infant_age_label}
              allowCash={isPermanent}
              allowCard={cardEnabled}
              submitting={submitting}
              externalError={error}
              initialDate={initialDate}
              initialAdults={initialAdults}
              initialChildren={initialChildren}
              submitLabels={{ cash: 'Confirmar reserva manual', mercadopago: 'Enviar link de Tarjeta', pix: 'Enviar link de PIX' }}
              onValidSubmit={handleValidSubmit}
              contextBanner={(
                <div className="rounded-xl border border-gold/20 bg-gold/5 p-3 md:p-4 flex gap-3">
                  <Info className="mt-0.5 h-4 w-4 shrink-0 text-gold" strokeWidth={2} aria-hidden />
                  <div className="text-xs text-cream/70 leading-relaxed">
                    <strong className="text-cream/90">Estás ingresando esta reserva como recomendador.</strong>{' '}
                    La orden quedará marcada como <em>ingresada manualmente</em>.
                    Elegí <strong>Efectivo</strong> si el pasajero paga en el momento,
                    o <strong>Tarjeta o PIX</strong> para enviarle al pasajero un link de pago por email.
                  </div>
                </div>
              )}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
