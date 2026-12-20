import { hoyBuenosAires, sumarMeses } from '../../lib/fechas';
import { useEffect, useMemo, useState } from 'react';
import { api, type AvailabilityDay } from '../../lib/api';
import type { SellerBookingInput } from '../../lib/sellerApi';
import type { ProductOption } from '../../types/api';
import TransferSection from '../TransferSection';
import Spinner from '../Spinner';
import AvailabilityCalendar from '../AvailabilityCalendar';
import NumberStepper from '../NumberStepper';
import PaxRows from './PaxRows';
import SimpleSelect from '../SimpleSelect';
import { computeBookingTotals, transferPriceRange, transferUnitPrice, transferZoneNote, round2 } from '../../lib/pricing';
import { zoneForHotel, useHotels } from '../../lib/hotels';
import { useOnlinePayments } from '../../lib/usePaymentMethods';
import { usd, formatAmount } from '../../lib/formato';

// Núcleo del formulario de reserva manual: datos del pasajero, disponibilidad en vivo,
// cálculo de precios, traslado y método de pago. Lo comparten el portal de vendedores
// (SellerBookingModal) y el admin (AdminBookingModal) — cada uno decide qué pasa con el
// payload validado vía onValidSubmit: el vendedor lo manda directo a la API, el admin lo
// lleva primero a un paso de confirmación (elige quién dispara la llamada de red).
export interface BookingFormTotals {
  ticketsUsd: number;
  transferUsd: number;
  infantTransferUsd: number;
  totalUsd: number;
}

export interface BookingFormProps {
  option: ProductOption;
  childrenAgeLabel?: string | null;
  infantAgeLabel?: string | null;
  allowCash: boolean;
  // Tarjeta (Mercado Pago + Pix) habilitada para esta cuenta -- lo decide solo el
  // admin de la plataforma (sellers.card_enabled), nunca el vendedor ni el admin de cuenta.
  allowCard: boolean;
  contextBanner: React.ReactNode;
  submitLabels: { cash: string; mercadopago: string; pix: string };
  submitting: boolean;
  externalError?: string | null;
  // Precarga la fecha del servicio (ej. viene de "Verificar disponibilidad") en vez de
  // arrancar siempre en hoy. Igual queda editable — el vendedor puede cambiarla.
  initialDate?: string;
  // Precarga la cantidad de pasajeros (misma fuente). Siguen editables.
  initialAdults?: number;
  initialChildren?: number;
  onValidSubmit: (payload: SellerBookingInput, totals: BookingFormTotals) => void;
}

const NATIONALITIES = [
  'Argentina', 'Brasil', 'Estados Unidos', 'Reino Unido', 'España',
  'Italia', 'Francia', 'Alemania', 'Chile', 'Uruguay', 'México', 'Otra',
];

export default function BookingForm({
  option, childrenAgeLabel, infantAgeLabel, allowCash, allowCard, contextBanner, submitLabels, submitting, externalError, initialDate, initialAdults, initialChildren, onValidSubmit,
}: BookingFormProps) {
  const [localError, setLocalError] = useState<string | null>(null);
  // `allowCard` es lo que permite la cuenta del vendedor; se cruza con los interruptores
  // globales del admin (Medios de pago) para saber qué botones mostrar de verdad.
  const { cardOn, pixOn, anyOnline } = useOnlinePayments(allowCard);
  const [paymentMethod, setPaymentMethod] = useState<'mercadopago' | 'cash' | 'pix'>(
    allowCash ? 'cash' : (cardOn ? 'mercadopago' : pixOn ? 'pix' : 'cash'),
  );
  // Si el medio elegido se apaga (cambió el interruptor global), pasa a uno disponible.
  useEffect(() => {
    if ((paymentMethod === 'mercadopago' && !cardOn) || (paymentMethod === 'pix' && !pixOn)) {
      setPaymentMethod(allowCash ? 'cash' : cardOn ? 'mercadopago' : pixOn ? 'pix' : 'cash');
    }
  }, [paymentMethod, cardOn, pixOn, allowCash]);
  const [cutoffTime, setCutoffTime] = useState<string | null>(null);
  const [remaining, setRemaining] = useState<number | null>(null);
  // 'none' no tiene traslado. 'optional' arranca en "No" (el pasajero decide si lo
  // suma, con costo aparte). 'included' arranca en "Sí" (ya viene sin costo, se
  // puede rechazar si no lo necesita).
  const [transferWanted, setTransferWanted] = useState(option.transfer_mode === 'included');
  const [transferHotel, setTransferHotel] = useState('');
  const [transferRoom, setTransferRoom] = useState('');
  // Monto que se le cobra al pasajero en efectivo. Es SOLO referencia visual para el
  // momento del cobro: no se envía al backend ni se guarda en ningún lado.
  const [chargedAmount, setChargedAmount] = useState('');

  const today = hoyBuenosAires();
  // 3 = fallback mientras carga el valor real configurado en el admin.
  const [horizonMonths, setHorizonMonths] = useState<number | null>(3);
  useEffect(() => {
    api.settings.bookingHorizon().then((d) => setHorizonMonths(d.months)).catch(() => {});
  }, []);
  const horizonDate = useMemo(() => {
    // "sin tope" → ventana amplia, el server manda la disponibilidad real
    return sumarMeses(hoyBuenosAires(), horizonMonths ?? 60);
  }, [horizonMonths]);

  const [form, setForm] = useState({
    name: '',
    email: '',
    phone: '',
    nationality: '',
    service_date: initialDate ?? today,
    adults: initialAdults ?? 2,
    // Si este tier no tiene precio de menor cargado, arranca en 0 sin importar lo que
    // venga precargado — el campo queda oculto y no tendría cómo editarse.
    children: option.price_child_usd != null ? (initialChildren ?? 0) : 0,
    infants: 0,
  });
  // Solo para validar que no haya un typo en el mail del pasajero — no se envía al backend.
  const [emailConfirm, setEmailConfirm] = useState('');

  const [availability, setAvailability] = useState<Map<string, AvailabilityDay>>(new Map());
  const [availabilityLoading, setAvailabilityLoading] = useState(false);

  useEffect(() => {
    api.settings.bookingCutoff().then((d) => setCutoffTime(d.time)).catch(() => {});
  }, []);

  useEffect(() => {
    let cancelled = false;
    setAvailabilityLoading(true);
    api.availability.forOption(option.id, today, horizonDate)
      .then((days) => {
        if (cancelled) return;
        setAvailability(new Map(days.map((d) => [d.date, d])));
      })
      .catch(() => { /* silencioso */ })
      .finally(() => { if (!cancelled) setAvailabilityLoading(false); });
    return () => { cancelled = true; };
  }, [option.id, today, horizonDate]);

  useEffect(() => {
    let cancelled = false;
    setRemaining(null);
    api.availability.remainingForDate(option.id, form.service_date)
      .then((d) => {
        if (cancelled) return;
        setRemaining(d.remaining);
        const total = form.adults + form.children;
        if (d.remaining < total) {
          const newAdults = Math.max(1, Math.min(form.adults, d.remaining));
          setForm((prev) => ({ ...prev, adults: newAdults, children: Math.max(0, d.remaining - newAdults) }));
        }
      })
      .catch(() => {});
    return () => { cancelled = true; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [option.id, form.service_date]);

  const selectedDay = availability.get(form.service_date);
  const selectedDateStatus = selectedDay?.status;
  const isDateBlocked = selectedDateStatus === 'full' || selectedDateStatus === 'closed';
  const isDateLow = selectedDateStatus === 'low';
  const supportsChildren = option.price_child_usd != null;
  const maxAdults = remaining != null ? Math.min(20, Math.max(1, remaining - form.children)) : 20;
  const maxChildren = remaining != null ? Math.min(20, Math.max(0, remaining - form.adults)) : 20;

  const totalPax = form.adults + form.children;
  // El traslado, cuando se suma, es siempre todo o nada: todos los pax de la
  // reserva, nunca una cantidad parcial. 'included' no cambia de precio según la
  // respuesta, pero igual se puede rechazar (no cargar hotel); 'optional' depende
  // del Sí/No que eligió quien reserva.
  const transferQty = option.transfer_mode !== 'none' && transferWanted ? totalPax : 0;

  // Zona de traslado según el hotel elegido — antes de elegirlo (o si la casa no
  // distingue por zona) se usa la zona base como estimado.
  useHotels();
  const transferZone = zoneForHotel(transferHotel);
  const zoneRange = transferPriceRange(option);

  const { ticketsUsd, transferUsd, infantTransferUsd, totalUsd } = useMemo(
    () => computeBookingTotals(option, form.adults, form.children, transferQty, supportsChildren, form.infants, transferZone),
    [option, form.adults, form.children, transferQty, supportsChildren, form.infants, transferZone],
  );

  // El aviso de "elegí el hotel" no puede quedar en rojo después de elegirlo.
  useEffect(() => { setLocalError(null); }, [transferHotel, transferWanted]);

  const updateField = <K extends keyof typeof form>(field: K, value: typeof form[K]) =>
    setForm((prev) => ({ ...prev, [field]: value }));

  // Validación manual en vez de la nativa del navegador (los popups por defecto no
  // se pueden estilizar) — el form usa noValidate y este chequeo decide qué mensaje
  // mostrar en el cartel de error ya existente, en el mismo orden en que aparecen los campos.
  // Cada error trae el id del campo que lo causó, para poder hacerle scroll + foco.
  const validate = (): { message: string; fieldId: string } | null => {
    if (form.name.trim().length < 2) return { message: 'Ingresá el nombre completo del pasajero.', fieldId: 'bf-name' };
    if (!form.email.trim()) return { message: 'Ingresá el email del pasajero.', fieldId: 'bf-email' };
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) return { message: 'Ingresá un email válido.', fieldId: 'bf-email' };
    if (form.email.trim().toLowerCase() !== emailConfirm.trim().toLowerCase()) {
      return { message: 'El email y su confirmación no coinciden.', fieldId: 'bf-email-confirm' };
    }
    if (form.phone.trim() && !/^\d{8,15}$/.test(form.phone.trim())) {
      return { message: 'El teléfono debe tener solo números, sin "+", espacios ni guiones (ej: 5491132368312).', fieldId: 'bf-phone' };
    }
    if (!form.nationality) return { message: 'Seleccioná la nacionalidad del pasajero.', fieldId: 'bf-nationality' };
    if (transferQty > 0 && !transferHotel) {
      return { message: 'Elegí el hotel de retiro, o indicá que no necesita traslado.', fieldId: 'bf-transfer' };
    }
    if (isDateBlocked) {
      if (selectedDateStatus === 'closed') {
        return {
          fieldId: 'bf-date',
          message: selectedDay?.reason === 'cutoff'
            ? 'El horario límite de reservas del día ya pasó.'
            : selectedDay?.reason === 'not_operating_day'
              ? 'El servicio no opera ese día de la semana.'
              : 'La casa no opera esa fecha.',
        };
      }
      return { message: 'Sin cupos para esa fecha.', fieldId: 'bf-date' };
    }
    return null;
  };

  // Lleva la vista (y el foco, si aplica) hasta el campo que falló la validación —
  // el form puede ser largo y sin esto el vendedor no siempre nota qué le falta.
  const scrollToField = (fieldId: string) => {
    const el = document.getElementById(fieldId);
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    if (el instanceof HTMLInputElement || el instanceof HTMLSelectElement) el.focus({ preventScroll: true });
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const validationError = validate();
    if (validationError) {
      setLocalError(validationError.message);
      scrollToField(validationError.fieldId);
      return;
    }
    setLocalError(null);
    onValidSubmit({
      option_id: option.id,
      service_date: form.service_date,
      adults: form.adults,
      children: form.children,
      infants: form.infants,
      customer: {
        name: form.name.trim(),
        email: form.email.trim().toLowerCase(),
        phone: form.phone.trim() || null,
        nationality: form.nationality || null,
      },
      payment_method: paymentMethod,
      transfer_qty: transferQty,
      transfer_hotel: transferQty > 0 ? (transferHotel || null) : null,
      transfer_room: transferQty > 0 ? (transferRoom.trim() || null) : null,
      transfer_zone: transferZone,
    }, { ticketsUsd, transferUsd, infantTransferUsd, totalUsd });
  };

  const error = localError ?? externalError ?? null;

  return (
    <>
      {contextBanner}
      {cutoffTime && (
        <p className="mt-3 inline-flex items-center gap-1.5 rounded-full border border-gold/20 bg-gold/5 px-3 py-1 text-xs text-cream/60">
          🕐 Reservas para hoy se toman hasta las <strong className="text-cream/80 ml-1">{cutoffTime}</strong> hs (hora BA)
        </p>
      )}

      {/* En escritorio, dos columnas (07/12, pedido de Agus: en una sola columna había que bajar mucho):
          a la izquierda pasajero, fecha y cantidades; a la derecha, fija al bajar, traslado, forma de
          pago, total y el botón. En celular sigue siendo una columna con el mismo orden. */}
      <form onSubmit={handleSubmit} noValidate className="mt-5 space-y-5 lg:space-y-0 lg:grid lg:grid-cols-2 lg:gap-8 lg:items-start">
        <div className="space-y-5 min-w-0">
        {/* Datos del pasajero */}
        <p className="text-xs uppercase tracking-[0.2em] text-gold-soft">Datos del pasajero</p>
        <div className="grid sm:grid-cols-2 gap-4">
          <Field label="Nombre completo" required>
            <input
              id="bf-name"
              type="text" maxLength={120}
              value={form.name} onChange={(e) => updateField('name', e.target.value)}
              className="input" placeholder="Nombre Apellido"
            />
          </Field>
          <Field label="Email" required>
            <input
              id="bf-email"
              type="email" maxLength={160}
              value={form.email} onChange={(e) => updateField('email', e.target.value)}
              className="input" placeholder="pasajero@email.com"
            />
          </Field>
          <Field label="Confirmar email" required hint="Volvé a escribirlo — no se puede pegar, para evitar errores de tipeo.">
            <input
              id="bf-email-confirm"
              type="email" maxLength={160}
              value={emailConfirm} onChange={(e) => setEmailConfirm(e.target.value)}
              onPaste={(e) => e.preventDefault()}
              className="input" placeholder="pasajero@email.com"
              autoComplete="off"
            />
          </Field>
          <Field
            label="Teléfono / WhatsApp"
            hint={'Sin "+" ni espacios ni guiones: código de país + código de área (sin el 0) + número (sin el 15). Ej: Buenos Aires → 5491132368312.'}
          >
            <input
              id="bf-phone"
              type="tel" maxLength={40}
              value={form.phone} onChange={(e) => updateField('phone', e.target.value)}
              className="input" placeholder="5491132368312"
            />
          </Field>
          <Field label="Nacionalidad" required>
            <SimpleSelect
              id="bf-nationality"
              value={form.nationality}
              onChange={(v) => updateField('nationality', v)}
              options={[
                { value: '', label: 'Seleccionar...' },
                ...NATIONALITIES.map((n) => ({ value: n, label: n })),
              ]}
            />
          </Field>
          <div className="sm:col-span-2" id="bf-date">
            <Field label="Fecha del servicio" required>
              <AvailabilityCalendar
                optionId={option.id}
                value={form.service_date}
                currentDate={form.service_date}
                onChange={(date) => updateField('service_date', date)}
              />
            </Field>
            {availabilityLoading && (
              <p className="mt-1 text-xs text-cream/40">Verificando disponibilidad...</p>
            )}
            {!availabilityLoading && selectedDateStatus === 'full' && (
              <p className="mt-1 text-xs text-bordeaux-light">⚠ Sin cupos para esta fecha.</p>
            )}
            {!availabilityLoading && selectedDateStatus === 'closed' && (
              <p className="mt-1 text-xs text-bordeaux-light">
                ⚠ {selectedDay?.reason === 'cutoff'
                  ? 'El horario límite de reservas del día ya pasó.'
                  : selectedDay?.reason === 'not_operating_day'
                    ? 'El servicio no opera ese día de la semana.'
                    : 'La casa no opera esa fecha.'}
              </p>
            )}
            {!availabilityLoading && isDateLow && (
              <p className="mt-1 text-xs text-gold-soft">
                ⚡ {selectedDay?.remaining != null
                  ? `Solo quedan ${selectedDay.remaining} lugar${selectedDay.remaining !== 1 ? 'es' : ''}`
                  : 'Quedan pocos lugares.'}
              </p>
            )}
          </div>
          <div className="sm:col-span-2">
            <PaxRows
              title="Pasajeros"
              rows={[
                { key: 'ad', label: 'Adultos', required: true, stepper: (
                  <NumberStepper value={form.adults} min={1} max={maxAdults} onChange={(v) => updateField('adults', v)}
                    cappedMessage={remaining != null ? 'Cupo máximo alcanzado para esta fecha' : undefined} />
                ) },
                ...(supportsChildren ? [{ key: 'men', label: 'Menores', hint: childrenAgeLabel, stepper: (
                  <NumberStepper value={form.children} min={0} max={maxChildren} onChange={(v) => updateField('children', v)}
                    cappedMessage={remaining != null ? 'Cupo máximo alcanzado para esta fecha' : undefined} />
                ) }] : []),
                { key: 'inf', label: 'Infantes', hint: infantAgeLabel, stepper: (
                  <NumberStepper value={form.infants} min={0} max={20} onChange={(v) => updateField('infants', v)} />
                ) },
              ]}
              note={option.transfer_mode === 'optional' ? 'Los infantes no pagan entrada, pero sí pagan traslado si se suma.' : undefined}
            />
          </div>
        </div>
        </div>

        <div className="space-y-5 min-w-0 lg:sticky lg:top-4">
        {/* Total */}
        <div className="rounded-lg bg-gold/5 border border-gold/20 p-5">
          {transferUsd > 0 && (
            <div className="space-y-1 mb-3 pb-3 border-b border-gold/15">
              <div className="flex items-baseline justify-between text-sm">
                <span className="text-cream/60">Entradas</span>
                <span className="text-cream/80">{usd(ticketsUsd)}</span>
              </div>
              <div className="flex items-baseline justify-between text-sm">
                <span className="text-cream/60">
                  Traslado ({form.adults + form.children + (infantTransferUsd > 0 ? form.infants : 0)} pax{zoneRange.hasZonePricing && transferHotel ? ` · ${transferZone === 'palermo' ? 'Palermo' : 'Centro'}` : ''})
                </span>
                <span className="text-cream/80">+{usd(round2(transferUsd + infantTransferUsd))}</span>
              </div>
              {zoneRange.hasZonePricing && !transferHotel && (
                <p className="text-[11px] text-cream/40 italic pt-1">
                  {(() => {
                    const n = transferZoneNote(option);
                    if (n.key.endsWith('free_centro')) return `El traslado está incluido desde Centro, Recoleta, Retiro, San Telmo y Puerto Madero. Desde Palermo: ${usd(n.params.price)}/pax — se confirma al elegir el hotel.`;
                    if (n.key.endsWith('free_palermo')) return `El traslado está incluido desde Palermo. Desde el resto de las zonas: ${usd(n.params.price)}/pax — se confirma al elegir el hotel.`;
                    return `El precio del traslado depende de la zona del hotel: ${usd(option.transfer_price_usd)}/pax en zona céntrica (Recoleta, Puerto Madero, San Telmo, Constitución) o ${usd(option.transfer_price_usd_palermo)}/pax en Palermo — se confirma al elegir el hotel.`;
                  })()}
                </p>
              )}
            </div>
          )}
          <div className="flex items-baseline justify-between">
            <span className="text-sm text-cream/70">{paymentMethod === 'cash' ? 'Precio sugerido' : 'Total'}</span>
            <span className="font-display text-3xl text-gold">{usd(totalUsd)}</span>
          </div>
          {paymentMethod === 'pix' && (
            <p className="mt-1 text-xs text-cream/50 text-right">El cobro se procesa en reales (BRL) por PIX.</p>
          )}
          {paymentMethod === 'cash' ? (
            <>
              <p className="mt-1 text-xs text-cream/50">
                Es una referencia: al pasajero se le cobra el monto que se defina. A nosotros se rinde solo el neto.
              </p>
              <div className="mt-4 pt-4 border-t border-gold/15">
                <label className="block">
                  <span className="block text-[13px] sm:text-sm font-medium text-cream/80 mb-1">
                    ¿Cuánto se le cobra al pasajero? <span className="text-cream/40">(USD · opcional)</span>
                  </span>
                  <input
                    type="number" min={0} step="0.01" inputMode="decimal"
                    value={chargedAmount}
                    onChange={(e) => setChargedAmount(e.target.value)}
                    className="input no-spinner"
                    placeholder={`Sugerido: ${formatAmount(totalUsd)}`}
                  />
                </label>
                <p className="mt-1.5 text-xs text-cream/40">
                  Es solo para referencia en el momento del cobro — no se guarda ni figura en ningún lado.
                </p>
              </div>
            </>
          ) : paymentMethod === 'mercadopago' ? (
            <p className="mt-1 text-xs text-cream/50 text-right">El cobro se procesa en ARS al tipo de cambio vigente.</p>
          ) : null}
        </div>

        {/* Traslado — cuando es opcional, quien reserva decide con Sí/No; siempre
            todo o nada para el grupo entero. */}
        {option.transfer_mode !== 'none' && (
          <div id="bf-transfer">
          <TransferSection
            totalPax={totalPax + form.infants}
            hotel={transferHotel}
            room={transferRoom}
            onHotelChange={setTransferHotel}
            onRoomChange={setTransferRoom}
            pickupWindow={option.pickup_window_es}
            lang="es"
            included={option.transfer_mode === 'included'}
            wanted={transferWanted}
            onWantedChange={(v) => { setTransferWanted(v); if (!v) { setTransferHotel(''); setTransferRoom(''); } }}
            pricePerPax={transferUnitPrice(option, transferZone)}
            hasZonePricing={zoneRange.hasZonePricing}
            zonePrices={{ centro: option.transfer_price_usd, palermo: option.transfer_price_usd_palermo }}
            zone={transferZone}
          />
          </div>
        )}

        {/* Método de pago */}
        <div className="rounded-lg border border-gold/15 bg-ink/30 p-4 space-y-2">
          <p className="text-xs uppercase tracking-widest text-gold-soft">Forma de pago</p>
          {!allowCash && allowCard && anyOnline && (
            <div className="rounded-md border border-bordeaux-light/30 bg-bordeaux-deep/20 px-3 py-2 text-xs text-bordeaux-light">
              Este recomendador solo tiene habilitado el pago online. El cobro en efectivo requiere autorización especial.
            </div>
          )}
          {!allowCard && (
            <div className="rounded-md border border-bordeaux-light/30 bg-bordeaux-deep/20 px-3 py-2 text-xs text-bordeaux-light">
              Este recomendador no tiene habilitado el cobro con tarjeta. Solo se puede cargar pago manual.
            </div>
          )}
          <div className={`grid gap-2 ${(allowCash ? 1 : 0) + (cardOn ? 1 : 0) + (pixOn ? 1 : 0) >= 3 ? 'grid-cols-1 sm:grid-cols-3' : (allowCash ? 1 : 0) + (cardOn ? 1 : 0) + (pixOn ? 1 : 0) === 2 ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1'}`}>
            {allowCash && (
              <button
                type="button"
                onClick={() => setPaymentMethod('cash')}
                className={`rounded-lg border px-3 py-2.5 text-sm text-left transition ${
                  paymentMethod === 'cash'
                    ? 'border-gold bg-gold/10 text-cream'
                    : 'border-gold/20 text-cream/50 hover:border-gold/40'
                }`}
              >
                <span className="block font-medium">Pago al recomendador</span>
                <span className="text-xs opacity-70">Efectivo en el momento</span>
              </button>
            )}
            {cardOn && (
              <button
                type="button"
                onClick={() => setPaymentMethod('mercadopago')}
                className={`rounded-lg border px-3 py-2.5 text-sm text-left transition ${
                  paymentMethod === 'mercadopago'
                    ? 'border-gold bg-gold/10 text-cream'
                    : 'border-gold/20 text-cream/50 hover:border-gold/40'
                }`}
              >
                <span className="block font-medium">Tarjeta</span>
                <span className="text-xs opacity-70">Visa / Mastercard / Amex</span>
              </button>
            )}
            {pixOn && (
              <button
                type="button"
                onClick={() => setPaymentMethod('pix')}
                className={`rounded-lg border px-3 py-2.5 text-sm text-left transition ${
                  paymentMethod === 'pix'
                    ? 'border-[#32BCAD] bg-[#32BCAD]/10 text-cream'
                    : 'border-[#32BCAD]/25 text-cream/50 hover:border-[#32BCAD]/50'
                }`}
              >
                <span className="block font-medium">PIX</span>
                <span className="text-xs opacity-70">En reales (BRL)</span>
              </button>
            )}
          </div>
          {paymentMethod === 'cash' && allowCash && (
            <p className="text-xs text-cream/50 pt-1">
              La reserva se ingresa como pendiente. El recomendador coordina el cobro con el pasajero.
            </p>
          )}
          {paymentMethod === 'mercadopago' && (
            <p className="text-xs text-cream/50 pt-1">
              Se le envía al pasajero por email el link de pago con tarjeta para completar el pago online.
            </p>
          )}
          {paymentMethod === 'pix' && (
            <p className="text-xs text-cream/50 pt-1">
              Se le envía al pasajero por email el link para pagar con PIX en reales (QR o clave copia e cola).
            </p>
          )}
        </div>

        {error && (
          <div role="alert" className="rounded-md border border-bordeaux-light/40 bg-bordeaux-deep/20 p-3 text-sm text-cream/90">
            {error}
          </div>
        )}

        <button
          type="submit"
          disabled={submitting || isDateBlocked}
          className="btn-primary w-full disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {submitting
            ? <><Spinner size="sm" className="mr-2" />Procesando...</>
            : isDateBlocked
              ? 'Elegí otra fecha'
              : paymentMethod === 'cash'
                ? submitLabels.cash
                : paymentMethod === 'pix'
                  ? submitLabels.pix
                  : submitLabels.mercadopago}
        </button>
        </div>
      </form>
    </>
  );
}

function Field({ label, required, hint, children }: { label: string; required?: boolean; hint?: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="block text-[13px] sm:text-sm font-medium text-cream/80 mb-1">
        {label} {required && <span className="text-gold">*</span>}
      </span>
      {children}
      {hint && <p className="mt-1 text-xs text-cream/40">{hint}</p>}
    </label>
  );
}
