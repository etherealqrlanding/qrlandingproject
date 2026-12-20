import { hoyBuenosAires, sumarMeses } from '../lib/fechas';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError, type AvailabilityDay } from '../lib/api';
import { getStoredRef } from '../lib/referral';
import type { ProductDetail, ProductOption } from '../types/api';
import { localized } from '../lib/i18nFields';
import TransferSection from './TransferSection';
import { useExchangeRate } from '../lib/useExchangeRate';
import Spinner from './Spinner';
import AvailabilityCalendar from './AvailabilityCalendar';
import Checkbox from './Checkbox';
import NumberStepper from './NumberStepper';
import PaxRows from './booking/PaxRows';
import SimpleSelect from './SimpleSelect';
import { computeBookingTotals, transferPriceRange, transferUnitPrice, transferZoneNote, round2 } from '../lib/pricing';
import { zoneForHotel, useHotels } from '../lib/hotels';
import { useOnlinePayments } from '../lib/usePaymentMethods';
import { payKey, cardTextKey } from '../lib/paymentCopy';
import BackClose from './BackClose';
import { X } from 'lucide-react';
import { usd, formatAmount } from '../lib/formato';

interface Props {
  product: ProductDetail;
  option: ProductOption;
  onClose: () => void;
  initialPaymentMethod?: 'mercadopago' | 'cash' | 'pix';
  // El vendedor referido tiene cobro en efectivo habilitado — muestra el botón
  // "Al vendedor" en el selector. Si es false, solo quedan tarjeta y PIX.
  showCash: boolean;
  // Tarjeta (Mercado Pago + Pix) habilitada para esta cuenta -- lo decide solo el
  // admin de la plataforma (sellers.card_enabled). Si es false, solo queda pago manual.
  showCard: boolean;
  // Precarga fecha/pasajeros/traslado (ej. vienen de la card de opciones o de
  // "Verificar disponibilidad"). Siguen editables.
  initialDate?: string;
  initialAdults?: number;
  initialChildren?: number;
  initialInfants?: number;
  // Precarga si el traslado (con costo) ya venía marcado "Sí" en la card de
  // opciones — así el precio no le salta al abrir el checkout. Solo aplica a
  // transfer_mode === 'optional' (ver transferWanted más abajo).
  initialTransferWanted?: boolean;
  // Hotel y habitación elegidos en la tarjeta del servicio: llegan ya cargados.
  initialTransferHotel?: string;
  initialTransferRoom?: string;
}

const PixIcon = (
  <svg viewBox="0 0 20 20" fill="none" className="h-4 w-4 shrink-0" aria-hidden>
    <path d="M10 2L18 10L10 18L2 10Z" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
    <circle cx="10" cy="10" r="2" fill="currentColor" />
  </svg>
);

const CreditCardIcon = (
  <svg viewBox="0 0 20 20" fill="none" className="h-4 w-4 shrink-0" aria-hidden>
    <rect x="2" y="5" width="16" height="11" rx="1.8" stroke="currentColor" strokeWidth="1.3" />
    <path d="M2 8.5H18" stroke="currentColor" strokeWidth="1.3" />
    <path d="M4.5 13H8" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
  </svg>
);

const NATIONALITIES = [
  'Argentina', 'Brasil', 'Estados Unidos', 'Reino Unido', 'España',
  'Italia', 'Francia', 'Alemania', 'Chile', 'Uruguay', 'México', 'Otra',
];

export default function CheckoutForm({ product, option, onClose, initialPaymentMethod, showCash, showCard, initialDate, initialAdults, initialChildren, initialInfants, initialTransferWanted, initialTransferHotel, initialTransferRoom }: Props) {
  const { t, i18n } = useTranslation();
  const lang = i18n.resolvedLanguage;
  const exchangeRate = useExchangeRate();
  // `showCard` es lo que permite la cuenta del vendedor; acá se cruza con los interruptores
  // globales del admin (Medios de pago) para saber qué botones mostrar de verdad.
  const { cardOn, pixOn, cardPrimary, refresh: refreshPayments } = useOnlinePayments(showCard);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const storedRef = getStoredRef();
  const [paymentMethod, setPaymentMethod] = useState<'mercadopago' | 'cash' | 'pix'>(
    initialPaymentMethod ?? (cardOn ? 'mercadopago' : pixOn ? 'pix' : 'cash'),
  );
  // Si el medio elegido se apaga (cambió el interruptor global), pasa al que quede disponible.
  useEffect(() => {
    if ((paymentMethod === 'mercadopago' && !cardOn) || (paymentMethod === 'pix' && !pixOn)) {
      setPaymentMethod(cardOn ? 'mercadopago' : pixOn ? 'pix' : 'cash');
    }
  }, [paymentMethod, cardOn, pixOn]);
  const [cutoffTime, setCutoffTime] = useState<string | null>(null);
  const [remaining, setRemaining] = useState<number | null>(null);
  // 'none' no tiene traslado, así que este estado no aplica. 'optional' arranca en
  // "No" (el cliente decide si lo suma, con costo aparte). 'included' arranca en
  // "Sí" (ya viene sin costo, el cliente puede rechazarlo si no lo necesita).
  const [transferWanted, setTransferWanted] = useState(initialTransferWanted ?? (option.transfer_mode === 'included'));
  const [transferHotel, setTransferHotel] = useState(initialTransferHotel ?? '');
  const [transferRoom, setTransferRoom] = useState(initialTransferRoom ?? '');
  const [termsAccepted, setTermsAccepted] = useState(false);
  // Validación en tiempo real: se marca "touched" recién al salir del campo (blur),
  // para no tirarle un error en la cara al pasajero mientras todavía está escribiendo.
  const [touched, setTouched] = useState<Record<'name' | 'phone' | 'email' | 'nationality', boolean>>({
    name: false, phone: false, email: false, nationality: false,
  });
  const markTouched = (field: keyof typeof touched) => setTouched((prev) => ({ ...prev, [field]: true }));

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
  const horizonDateLabel = useMemo(() => {
    if (horizonMonths == null) return null;
    const locale = lang === 'en' ? 'en-US' : lang === 'pt' ? 'pt-BR' : 'es-AR';
    return new Date(`${horizonDate}T00:00:00`).toLocaleDateString(locale, { day: 'numeric', month: 'long', year: 'numeric' });
  }, [horizonDate, horizonMonths, lang]);

  const [form, setForm] = useState({
    name: '',
    email: '',
    emailConfirm: '',
    phone: '',
    nationality: '',
    service_date: initialDate ?? today,
    adults: initialAdults ?? 2,
    // Si este tier no tiene precio de menor cargado, arranca en 0 sin importar lo
    // precargado — el campo queda oculto y no tendría cómo editarse (mismo criterio
    // que BookingForm).
    children: option.price_child_usd != null ? (initialChildren ?? 0) : 0,
    infants: initialInfants ?? 0,
  });

  // Disponibilidad por fecha de la option seleccionada
  const [availability, setAvailability] = useState<Map<string, AvailabilityDay>>(new Map());
  const [availabilityLoading, setAvailabilityLoading] = useState(false);

  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = prev; };
  }, []);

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
      .catch(() => { /* silencioso, dejamos pasar y validamos en backend */ })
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
  const isPastDate = form.service_date < today;
  const isDateBlocked = isPastDate || selectedDateStatus === 'full' || selectedDateStatus === 'closed';
  const isDateLow = selectedDateStatus === 'low';

  const supportsChildren = option.price_child_usd != null;
  const maxAdults = remaining != null ? Math.min(20, Math.max(1, remaining - form.children)) : 20;
  const maxChildren = remaining != null ? Math.min(20, Math.max(0, remaining - form.adults)) : 20;

  const totalPax = form.adults + form.children;
  // El traslado, cuando se suma, es siempre todo o nada: todos los pax de la
  // reserva, nunca una cantidad parcial. 'included' no cambia de precio según la
  // respuesta, pero el pasajero igual puede no usarlo (no cargar hotel); 'optional'
  // depende del Sí/No que eligió el cliente. Ambos casos usan el mismo estado
  // `transferWanted` (arranca en true para included, false para optional).
  const transferQty = option.transfer_mode !== 'none' && transferWanted ? totalPax : 0;

  // Zona de traslado según el hotel elegido — antes de elegirlo (o si la casa no
  // distingue por zona) se usa la zona base como estimado.
  useHotels(); // vuelve a dibujar cuando llega la lista de hoteles (zona = tarifa)
  const transferZone = zoneForHotel(transferHotel);
  const zoneRange = transferPriceRange(option);

  const { ticketsUsd, transferUsd, infantTransferUsd, totalUsd } = useMemo(
    () => computeBookingTotals(option, form.adults, form.children, transferQty, supportsChildren, form.infants, transferZone),
    [option, form.adults, form.children, transferQty, supportsChildren, form.infants, transferZone],
  );

  const totalArs = exchangeRate != null ? Math.round(totalUsd * exchangeRate) : null;

  // El aviso de "elegí el hotel" no puede quedar en rojo después de elegirlo.
  useEffect(() => { setError(null); }, [transferHotel, transferWanted]);

  const updateField = <K extends keyof typeof form>(field: K, value: typeof form[K]) =>
    setForm((prev) => ({ ...prev, [field]: value }));

  const submitLabel = (() => {
    if (isDateBlocked) return t('checkout.choose_another_date');
    if (paymentMethod === 'cash') return t('checkout.confirm_booking');
    if (paymentMethod === 'pix') return t('checkout.pay_with_pix');
    return t('checkout.pay_with_mp');
  })();

  const checkoutInput = {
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
    ref_code: storedRef,
    transfer_qty: transferQty,
    transfer_hotel: transferQty > 0 ? (transferHotel || null) : null,
    transfer_room: transferQty > 0 ? (transferRoom.trim() || null) : null,
    // Zona del hotel elegido -- decide si se cobra transfer_price_usd_palermo en
    // vez del precio base. Solo importa si la casa realmente distingue por zona.
    transfer_zone: transferZone,
    terms_accepted: termsAccepted,
  };

  // Errores por campo — se usan para el feedback en vivo (debajo de cada input,
  // recién visible una vez que el campo fue "touched") y también los reutiliza
  // validate() de abajo para el cartel de error al enviar.
  const nameError = form.name.trim().length < 2 ? t('checkout.name_required') : null;
  const phoneError = !form.phone.trim() ? t('checkout.phone_required') : null;
  const emailError = !form.email.trim()
    ? t('checkout.email_required')
    : !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())
      ? t('checkout.email_invalid')
      : null;
  const nationalityError = !form.nationality ? t('checkout.nationality_required') : null;

  // Validación manual en vez de la nativa del navegador (los popups por defecto no
  // se pueden estilizar y quedan inconsistentes entre navegadores) — el form usa
  // noValidate y este chequeo decide qué mensaje mostrar en el cartel de error ya
  // existente, en el mismo orden visual en que aparecen los campos.
  const validate = (): string | null => {
    if (nameError) return nameError;
    if (phoneError) return phoneError;
    if (emailError) return emailError;
    if (form.email.trim().toLowerCase() !== form.emailConfirm.trim().toLowerCase()) return t('checkout.email_mismatch');
    if (nationalityError) return nationalityError;
    // Con traslado hay que saber dónde buscar al pasajero (el servidor también lo exige).
    if (transferQty > 0 && !transferHotel) return t('checkout.transfer_hotel_required');
    if (!termsAccepted) return t('checkout.terms_required');
    if (form.service_date < today) return t('checkout.date_past');
    if (isDateBlocked) {
      if (selectedDateStatus === 'full') return t('checkout.date_full');
      if (selectedDay?.reason === 'cutoff') return t('checkout.date_closed_cutoff');
      if (selectedDay?.reason === 'not_operating_day') return t('checkout.date_closed_day');
      if (selectedDay?.reason === 'beyond_horizon') return t('checkout.date_closed_horizon');
      return t('checkout.date_closed');
    }
    return null;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const validationError = validate();
    if (validationError) {
      setError(validationError);
      setTouched({ name: true, phone: true, email: true, nationality: true });
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      if (paymentMethod === 'cash') {
        const response = await api.checkout.createCashOrder(checkoutInput);
        globalThis.location.href = `/checkout/cash?order=${encodeURIComponent(response.order_public_id)}`;
      } else if (paymentMethod === 'pix') {
        const response = await api.checkout.createPixOrder(checkoutInput);
        globalThis.location.href = `/checkout/pix?order=${encodeURIComponent(response.order_public_id)}`;
      } else {
        const response = await api.checkout.createPreference(checkoutInput);
        globalThis.location.href = response.init_point;
      }
    } catch (err) {
      const message = err instanceof ApiError ? err.message : (err as Error).message;
      if (message === 'PAYMENT_METHOD_DISABLED') {
        // El admin apagó el medio mientras el cliente completaba el formulario.
        refreshPayments();
        setError(t('checkout.method_disabled'));
      } else {
        setError(message);
      }
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-ink/85 backdrop-blur-sm animate-modal-backdrop">
      <BackClose onClose={onClose} />
      <div className="min-h-full flex items-start justify-center p-3 sm:p-4 py-4 sm:py-8">
      <div className="relative w-full max-w-2xl lg:max-w-5xl rounded-2xl bg-ink-soft border border-gold/20 animate-modal-panel">
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="absolute right-3 top-3 sm:right-4 sm:top-4 flex h-9 w-9 items-center justify-center rounded-xl border border-cream/15 bg-ink/60 text-cream/70 hover:text-cream active:scale-95 transition"
        >
          <X className="h-4 w-4" strokeWidth={2} aria-hidden />
        </button>

        <div className="p-4 sm:p-7 border-b border-gold/10">
          <p className="text-[11px] sm:text-xs font-medium uppercase tracking-[0.2em] sm:tracking-[0.3em] text-gold-soft pr-10">
            {product.venue_name}
          </p>
          <h2 className="mt-1.5 md:mt-2 font-display text-2xl md:text-3xl text-cream">
            {localized(option, 'name', lang)}
          </h2>
          {cutoffTime && (
            <p className="mt-3 inline-flex items-center gap-1.5 rounded-full border border-gold/20 bg-gold/5 px-3 py-1 text-xs text-cream/60">
              🕐 {t('checkout.cutoff_notice', { time: cutoffTime })}
            </p>
          )}
        </div>

        {/* En escritorio, dos columnas (07/12): datos, fecha y pasajeros a la izquierda; total, traslado,
            pago y el botón a la derecha, fija al bajar. En celular, una columna con el mismo orden. */}
        <form onSubmit={handleSubmit} noValidate className="p-4 sm:p-7 space-y-3.5 sm:space-y-5 lg:space-y-0 lg:grid lg:grid-cols-2 lg:gap-8 lg:items-start">
          <div className="space-y-3.5 sm:space-y-5 min-w-0">
          <div className="grid sm:grid-cols-2 gap-3 sm:gap-4">
            <Field label={t('checkout.name')} required>
              <input
                type="text" maxLength={120}
                value={form.name} onChange={(e) => updateField('name', e.target.value)}
                onBlur={() => markTouched('name')}
                className={`input ${touched.name && nameError ? 'border-bordeaux-light/60' : ''}`}
                autoComplete="name"
              />
              {touched.name && nameError && (
                <p role="alert" className="mt-1 text-xs text-bordeaux-light">⚠ {nameError}</p>
              )}
            </Field>
            <Field label={t('checkout.phone')} required>
              <input
                type="tel" maxLength={40}
                value={form.phone} onChange={(e) => updateField('phone', e.target.value)}
                onBlur={() => markTouched('phone')}
                className={`input ${touched.phone && phoneError ? 'border-bordeaux-light/60' : ''}`}
                placeholder="+54 9 11 1234 5678"
                autoComplete="tel"
              />
              {touched.phone && phoneError && (
                <p role="alert" className="mt-1 text-xs text-bordeaux-light">⚠ {phoneError}</p>
              )}
            </Field>
            <Field label={t('checkout.email')} required>
              <input
                type="email" maxLength={160}
                value={form.email} onChange={(e) => updateField('email', e.target.value)}
                onBlur={() => markTouched('email')}
                className={`input ${touched.email && emailError ? 'border-bordeaux-light/60' : ''}`}
                autoComplete="email"
              />
              {touched.email && emailError && (
                <p role="alert" className="mt-1 text-xs text-bordeaux-light">⚠ {emailError}</p>
              )}
            </Field>
            <Field label={t('checkout.email_confirm')} required>
              <input
                type="email" maxLength={160}
                value={form.emailConfirm} onChange={(e) => updateField('emailConfirm', e.target.value)}
                className={`input ${form.emailConfirm && form.emailConfirm.trim().toLowerCase() !== form.email.trim().toLowerCase() ? 'border-bordeaux-light/60' : ''}`}
                autoComplete="off"
                onPaste={(e) => e.preventDefault()}
              />
              {form.emailConfirm && form.emailConfirm.trim().toLowerCase() !== form.email.trim().toLowerCase() && (
                <p className="mt-1 text-xs text-bordeaux-light">⚠ {t('checkout.email_mismatch')}</p>
              )}
            </Field>
            <div className="sm:col-span-2 rounded-lg bg-gold/5 border border-gold/20 px-4 py-3 flex gap-3 items-start">
              <span className="text-gold mt-0.5 text-base leading-none">✉</span>
              <p className="text-xs text-cream/70 leading-relaxed">{t('checkout.contact_info_notice')}</p>
            </div>
            <Field label={t('checkout.nationality')} required>
              <SimpleSelect
                value={form.nationality}
                onChange={(v) => { updateField('nationality', v); markTouched('nationality'); }}
                error={touched.nationality && Boolean(nationalityError)}
                options={[
                  { value: '', label: t('checkout.select') },
                  ...NATIONALITIES.map((n) => ({ value: n, label: n })),
                ]}
              />
              {touched.nationality && nationalityError && (
                <p role="alert" className="mt-1 text-xs text-bordeaux-light">⚠ {nationalityError}</p>
              )}
            </Field>
            <div className="sm:col-span-2">
              <Field
                label={t('checkout.service_date')} required
                hint={horizonDateLabel ? t('checkout.horizon_notice', { date: horizonDateLabel }) : undefined}
              >
                <AvailabilityCalendar
                  optionId={option.id}
                  value={form.service_date}
                  currentDate={form.service_date}
                  onChange={(date) => updateField('service_date', date)}
                />
              </Field>
              {availabilityLoading && (
                <p className="mt-1 text-xs text-cream/40">{t('checkout.checking_availability')}</p>
              )}
              {!availabilityLoading && selectedDateStatus === 'full' && (
                <p className="mt-1 text-xs text-bordeaux-light">⚠ {t('checkout.date_full')}</p>
              )}
              {!availabilityLoading && selectedDateStatus === 'closed' && (
                <p className="mt-1 text-xs text-bordeaux-light">
                  ⚠ {selectedDay?.reason === 'cutoff'
                    ? t('checkout.date_closed_cutoff')
                    : selectedDay?.reason === 'not_operating_day'
                      ? t('checkout.date_closed_day')
                      : selectedDay?.reason === 'beyond_horizon'
                        ? t('checkout.date_closed_horizon')
                        : t('checkout.date_closed')}
                </p>
              )}
              {!availabilityLoading && isDateLow && (
                <p className="mt-1 text-xs text-gold-soft">
                  ⚡ {selectedDay?.remaining != null
                    ? `Solo quedan ${selectedDay.remaining} lugar${selectedDay.remaining !== 1 ? 'es' : ''}`
                    : t('checkout.date_low')}
                </p>
              )}
            </div>
            <div className="sm:col-span-2">
              <PaxRows
                title={t('checkout.passengers')}
                rows={[
                  { key: 'ad', label: t('checkout.adults'), required: true, stepper: (
                    <NumberStepper value={form.adults} min={1} max={maxAdults} onChange={(v) => updateField('adults', v)}
                      cappedMessage={remaining != null ? t('checkout.capacity_max_reached') : undefined} />
                  ) },
                  ...(supportsChildren ? [{ key: 'men', label: t('checkout.children'), hint: product.children_age_label, stepper: (
                    <NumberStepper value={form.children} min={0} max={maxChildren} onChange={(v) => updateField('children', v)}
                      cappedMessage={remaining != null ? t('checkout.capacity_max_reached') : undefined} />
                  ) }] : []),
                  { key: 'inf', label: t('checkout.infants'), hint: product.infant_age_label, stepper: (
                    <NumberStepper value={form.infants} min={0} max={20} onChange={(v) => updateField('infants', v)} />
                  ) },
                ]}
                note={option.transfer_mode === 'optional' ? t('product.infant_transfer_note') : undefined}
              />
            </div>
          </div>
          </div>

          <div className="space-y-3.5 sm:space-y-5 min-w-0 lg:sticky lg:top-4">
          <div className="rounded-xl bg-gold/5 border border-gold/20 p-3.5 sm:p-5">
            {transferUsd > 0 && (
              <div className="space-y-1 mb-3 pb-3 border-b border-gold/15">
                <div className="flex items-baseline justify-between text-sm">
                  <span className="text-cream/60">{t('checkout.tickets')}</span>
                  <span className="text-cream/80">{usd(ticketsUsd)}</span>
                </div>
                <div className="flex items-baseline justify-between text-sm">
                  <span className="text-cream/60">
                    {t('checkout.transfer')} ({transferQty + (infantTransferUsd > 0 ? form.infants : 0)} pax{zoneRange.hasZonePricing && transferHotel ? ` · ${transferZone === 'palermo' ? 'Palermo' : 'Centro'}` : ''})
                  </span>
                  <span className="text-cream/80">+ {usd(round2(transferUsd + infantTransferUsd))}</span>
                </div>
                {zoneRange.hasZonePricing && !transferHotel && (
                  <p className="text-[11px] text-cream/40 italic pt-1">{t(transferZoneNote(option).key, transferZoneNote(option).params)}</p>
                )}
              </div>
            )}
            <div className="flex items-start justify-between gap-4">
              <span className="text-sm text-cream/70 pt-2">
                {transferUsd > 0 && zoneRange.hasZonePricing && !transferHotel
                  ? `${t('checkout.total')} (${t('product.transfer_from')})`
                  : t('checkout.total')}
              </span>
              <div className="text-right">
                <p className="font-display text-3xl text-gold">{usd(totalUsd)}</p>
                {totalArs != null && (
                  <p className="text-xs text-cream/50 mt-1">
                    ≈ ARS {formatAmount(Math.round(totalArs))}
                  </p>
                )}
              </div>
            </div>
            <div className="mt-4 pt-3 border-t border-gold/10 flex gap-2 items-start">
              <span className="text-gold-soft shrink-0 leading-none mt-0.5">💱</span>
              <p className="text-xs text-cream/60 leading-relaxed">{t(payKey('checkout.currency_notice', { cardOn, pixOn }))}</p>
            </div>
          </div>

          {/* Traslado — solo si la option lo tiene (opcional u incluido). Cuando es
              opcional, el cliente decide con Sí/No; siempre todo o nada para el
              grupo entero, nunca una cantidad parcial de pasajeros. */}
          {option.transfer_mode !== 'none' && (
            <TransferSection
              totalPax={totalPax + form.infants}
              hotel={transferHotel}
              room={transferRoom}
              onHotelChange={setTransferHotel}
              onRoomChange={setTransferRoom}
              pickupWindow={localized(option, 'pickup_window', lang)}
              lang={lang === 'en' || lang === 'pt' ? lang : 'es'}
              included={option.transfer_mode === 'included'}
              wanted={transferWanted}
              onWantedChange={(v) => { setTransferWanted(v); if (!v) { setTransferHotel(''); setTransferRoom(''); } }}
              pricePerPax={transferUnitPrice(option, transferZone)}
              hasZonePricing={zoneRange.hasZonePricing}
              zonePrices={{ centro: option.transfer_price_usd, palermo: option.transfer_price_usd_palermo }}
              zone={transferZone}
            />
          )}

          {/* Selector de método de pago — siempre visible, sin importar desde dónde se
              abrió el formulario (tier card o resumen), para que quien no vio el resumen
              (típico en mobile, si no bajó hasta el final) igual pueda elegir acá. */}
          <div className="rounded-xl border border-gold/15 bg-ink/30 p-3 sm:p-4 space-y-2">
            <p className="text-xs uppercase tracking-widest text-gold-soft">{t('checkout.payment_method')}</p>
            <div className={`grid gap-2 ${(cardOn ? 1 : 0) + (pixOn ? 1 : 0) + (showCash ? 1 : 0) >= 3 ? 'grid-cols-1 sm:grid-cols-3' : (cardOn ? 1 : 0) + (pixOn ? 1 : 0) + (showCash ? 1 : 0) === 2 ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1'}`}>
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
                  <span className="flex items-center gap-1.5 font-medium">{CreditCardIcon}{t('payment_methods.card_brands')}</span>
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
                  <span className="flex items-center gap-1.5 font-medium">{PixIcon}PIX</span>
                  <span className="text-xs opacity-70">{t('payment_methods.pix_short')}</span>
                </button>
              )}
              {showCash && (
                <button
                  type="button"
                  onClick={() => setPaymentMethod('cash')}
                  className={`rounded-lg border px-3 py-2.5 text-sm text-left transition ${
                    paymentMethod === 'cash'
                      ? 'border-gold bg-gold/10 text-cream'
                      : 'border-gold/20 text-cream/50 hover:border-gold/40'
                  }`}
                >
                  <span className="block font-medium">{t('payment_methods.cash_label')}</span>
                  <span className="text-xs opacity-70">{t('payment_methods.cash_short')}</span>
                </button>
              )}
            </div>
            {paymentMethod === 'cash' && showCash && (
              <p className="text-xs text-cream/50 pt-1">{t('checkout.cash_note')}</p>
            )}
            {paymentMethod === 'pix' && (
              <p className="text-xs text-cream/50 pt-1">{t('checkout.pix_note')}</p>
            )}
          </div>

          <div className="flex items-start gap-2.5">
            <Checkbox id="checkout-terms" checked={termsAccepted} onChange={setTermsAccepted} className="mt-0.5" />
            <label htmlFor="checkout-terms" className="text-sm text-cream/70 cursor-pointer select-none">
              {t('checkout.terms_prefix')}{' '}
              <a
                href="/terminos-y-condiciones"
                target="_blank"
                rel="noopener noreferrer"
                onClick={(e) => e.stopPropagation()}
                className="text-gold underline decoration-gold/40 hover:text-gold-soft"
              >
                {t('nav.terms')}
              </a>
            </label>
          </div>

          {error && (
            <div role="alert" className="rounded-md border border-bordeaux-light/40 bg-bordeaux-deep/20 p-3 text-sm text-cream/90">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting || isDateBlocked || !termsAccepted}
            className="btn-primary w-full disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {submitting ? (
              <><Spinner size="sm" className="mr-2" />{t('checkout.processing')}</>
            ) : submitLabel}
          </button>

          {paymentMethod === 'mercadopago' && (
            <p className="text-xs text-cream/40 text-center">{t(cardTextKey('checkout.mp_redirect_note', cardPrimary))}</p>
          )}
          </div>
        </form>
      </div>
      </div>
    </div>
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
