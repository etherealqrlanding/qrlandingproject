import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { api } from '../lib/api';
import type { OrderStatus } from '../lib/api';
import { montoUsd } from '../lib/formato';
import {
  shouldPollReturn, shouldOfferMpRefresh, isConfirmingPayment, RETURN_POLL_INTERVAL_MS, type ReturnVariant, returnTitleVariant } from '../lib/checkoutReturnLogic';

type Variant = 'success' | 'failure' | 'pending' | 'cash';

interface Props {
  variant: Variant;
}

export default function CheckoutReturn({ variant }: Props) {
  const { t, i18n } = useTranslation();
  const [params] = useSearchParams();
  const orderId = params.get('order');
  const [order, setOrder] = useState<OrderStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState(false);
  const [fallbackBusy, setFallbackBusy] = useState(false);
  const [fallbackError, setFallbackError] = useState(false);
  const [paymentInProgress, setPaymentInProgress] = useState(false);
  const [attempt, setAttempt] = useState(0);
  // 'cash' no es un retorno de MP: no aplica polling ni regenerar link.
  const returnVariant: ReturnVariant | null = variant === 'cash' ? null : variant;

  useEffect(() => {
    if (!orderId) { setLoading(false); return; }
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = async (tries: number) => {
      // En los retornos de Mercado Pago confirmamos el pago consultando MP
      // directamente (respaldo del webhook): si el cobro se aprobó, la orden
      // queda 'paid' y se dispara el email, aunque el webhook no haya llegado.
      if (variant === 'success' || variant === 'pending') {
        try { await api.checkout.syncOrder(orderId); } catch { /* seguimos igual */ }
      }
      let o: OrderStatus | null = null;
      try {
        o = await api.checkout.getOrder(orderId);
        if (!cancelled) setOrder(o);
      } catch { /* mostramos el mensaje genérico igual */ }
      if (!cancelled) setLoading(false);
      // MP puede tardar unos segundos en registrar el pago: re-consultamos antes de decidir
      // (ver checkoutReturnLogic.ts — evita ofrecer "pagar de nuevo" sobre un pago ya hecho).
      if (!cancelled && returnVariant && shouldPollReturn(returnVariant, o?.is_hold, tries + 1)) {
        timer = setTimeout(() => { load(tries + 1); }, RETURN_POLL_INTERVAL_MS);
      }
    };
    load(0);
    return () => { cancelled = true; if (timer) clearTimeout(timer); };
  }, [orderId, variant, attempt]);

  // El título dice lo que se pudo comprobar, no lo que sugiere la dirección de la página.
  const config = VARIANTS[returnTitleVariant({ variant, loading, orderStatus: order?.status, hasOrderId: Boolean(orderId) })];

  // Regenerar el link de MP solo si el pago FALLÓ o si el link venció de verdad. En éxito o
  // pendiente con el link vigente, el pago puede estar por confirmarse: ofrecer "pagar de
  // nuevo" ahí era la vía directa a un doble cobro.
  const offerRefreshMp = !paymentInProgress && returnVariant != null && shouldOfferMpRefresh({
    variant: returnVariant,
    isHold: order?.is_hold,
    paymentMethod: order?.payment_method,
    holdExpiresAt: order?.hold_expires_at,
    mpAvailable: order?.mp_refresh_available,
    now: Date.now(),
  });
  const confirmingPayment = (paymentInProgress && order?.is_hold === true)
    || (returnVariant != null && isConfirmingPayment(returnVariant, order?.is_hold, offerRefreshMp));

  const handleRefreshMp = async () => {
    if (!orderId) return;
    setRefreshing(true);
    setRefreshError(false);
    try {
      const res = await api.checkout.refreshMp(orderId);
      globalThis.location.href = res.init_point;
    } catch (err) {
      // 409 PAYMENT_IN_PROGRESS: el servidor encontró un pago aprobado o en curso para esta
      // reserva (no genera otro link). Se re-consulta la orden en vez de mostrar un error.
      if ((err as Error).message === 'PAYMENT_IN_PROGRESS') {
        try { setOrder(await api.checkout.getOrder(orderId)); } catch { /* igual */ }
        setPaymentInProgress(true);
      } else {
        setRefreshError(true);
      }
      setRefreshing(false);
    }
  };

  // Tarjeta rechazada (típico en tarjetas internacionales con Mercado Pago): si hay otra vía
  // de tarjeta prendida, se ofrece reintentar el MISMO cupo sin empezar de nuevo.
  const canFallback = !paymentInProgress && variant === 'failure' && order?.card_fallback_available === true;

  // Si no hay link de Mercado Pago al que volver, no es "otra vía": es volver a intentar.
  const retrySameWay = order?.mp_refresh_available === false;
  const fallbackText = (k: string) => t(`return.${retrySameWay ? 'retry' : 'fallback'}_${k}`);

  const handleFallback = async () => {
    if (!orderId) return;
    setFallbackBusy(true);
    setFallbackError(false);
    try {
      const res = await api.checkout.cardFallback(orderId);
      globalThis.location.href = res.init_point;
    } catch (err) {
      // Ya hay un pago aprobado o en curso: no se ofrece otro cobro.
      if ((err as Error).message === 'PAYMENT_IN_PROGRESS') {
        try { setOrder(await api.checkout.getOrder(orderId)); } catch { /* igual */ }
        setPaymentInProgress(true);
      } else {
        setFallbackError(true);
      }
      setFallbackBusy(false);
    }
  };

  return (
    <section className="container-narrow py-12 md:py-24">
      <div className="max-w-xl mx-auto text-center">
        <div className={`mx-auto h-16 w-16 rounded-full flex items-center justify-center text-3xl ${config.iconBg}`}>
          {config.icon}
        </div>
        <h1 className="mt-5 md:mt-6 font-display text-3xl md:text-4xl text-cream">
          {t(config.titleKey)}
        </h1>
        <p className="mt-3 text-cream/70">
          {t(config.subtitleKey)}
        </p>

        {variant === 'cash' && (
          // Reserva con pago en efectivo: lo primero que se pregunta es "¿y ahora qué hago?". Se le dice que ya le
          // mandamos un email (a qué casilla) y los pasos para que el recomendador confirme el pago y le llegue el ticket.
          <div className="mt-8 rounded-lg border border-gold/30 bg-gold/5 p-5 text-left">
            <p className="text-sm text-cream/85">
              {order?.customer_email
                ? t('return.cash_email_sent', { email: order.customer_email })
                : t('return.cash_email_sent_generic')}
            </p>
            <p className="mt-4 text-xs uppercase tracking-widest text-gold-soft">{t('return.cash_steps_title')}</p>
            <ol className="mt-2 space-y-2.5">
              {(['cash_step1', 'cash_step2', 'cash_step3'] as const).map((k, i) => (
                <li key={k} className="flex items-start gap-3 text-sm text-cream/80">
                  <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-gold/40 bg-gold/10 text-xs font-semibold text-gold">{i + 1}</span>
                  <span>{t(`return.${k}`)}</span>
                </li>
              ))}
            </ol>
            <p className="mt-4 text-xs text-cream/55">{t('return.cash_deadline')}</p>
          </div>
        )}

        {orderId && (
          <div className="mt-8 rounded-lg border border-gold/15 bg-ink-soft p-6 text-left">
            <p className="text-xs uppercase tracking-widest text-gold-soft">{t('return.order_ref')}</p>
            <p className="mt-1 font-mono text-sm text-cream/80 break-all">{orderId}</p>

            {!loading && order && (
              <div className="mt-4 pt-4 border-t border-gold/10 grid grid-cols-2 gap-3 text-sm">
                <div>
                  <p className="text-cream/50">{t('return.amount')}</p>
                  <p className="text-cream">USD {montoUsd(order.total_usd, i18n.language)}</p>
                </div>
                <div>
                  <p className="text-cream/50">{t('return.status')}</p>
                  <p className={statusColor(order.status)}>{t(`return.status_${order.status}`)}</p>
                </div>
                {order.payment_method === 'cash' && (
                  <div className="col-span-2">
                    <p className="text-xs text-gold-soft">{t('return.cash_method')}</p>
                  </div>
                )}
              </div>
            )}
            {!loading && !order && (
              <p className="mt-3 text-sm text-cream/50">{t('return.order_not_found')}</p>
            )}
          </div>
        )}

        {canFallback && (
          <div className="mt-8 rounded-lg border border-gold/40 bg-gold/10 p-5">
            <p className="font-medium text-cream">{fallbackText('title')}</p>
            <p className="mt-1 text-sm text-cream/70">{fallbackText('message')}</p>
            {fallbackError && (
              <p role="alert" className="mt-2 text-sm text-bordeaux-light">{t('return.fallback_error')}</p>
            )}
            <button
              type="button"
              onClick={handleFallback}
              disabled={fallbackBusy}
              className="btn-primary mt-3 disabled:opacity-50"
            >
              {fallbackBusy ? '…' : fallbackText('button')}
            </button>
          </div>
        )}

        {confirmingPayment && (
          <div className="mt-8 rounded-lg border border-gold-soft/30 bg-gold-soft/5 p-5">
            <p className="text-sm text-cream/80">{t('return.mp_confirming_message')}</p>
          </div>
        )}

        {offerRefreshMp && !canFallback && (
          <div className="mt-8 rounded-lg border border-gold-soft/30 bg-gold-soft/5 p-5">
            <p className="text-sm text-cream/80">{t('return.mp_expired_message')}</p>
            {refreshError && (
              <p role="alert" className="mt-2 text-sm text-bordeaux-light">{t('return.mp_refresh_error')}</p>
            )}
            <button
              type="button"
              onClick={handleRefreshMp}
              disabled={refreshing}
              className="btn-primary mt-3 disabled:opacity-50"
            >
              {refreshing ? '…' : t('return.mp_refresh_button')}
            </button>
          </div>
        )}

        {!loading && !order && orderId && (
          <button type="button" onClick={() => { setLoading(true); setAttempt((n) => n + 1); }} className="btn-primary mt-6">
            {t('return.retry_check')}
          </button>
        )}

        <div className="mt-10 flex flex-wrap gap-3 justify-center">
          <Link to="/shows" className="btn-ghost">{t('return.back_to_shows')}</Link>
          <Link to="/" className="btn-primary">{t('return.back_home')}</Link>
        </div>
      </div>
    </section>
  );
}

const VARIANTS: Record<Variant | 'checking' | 'unverified', {
  icon: string;
  iconBg: string;
  titleKey: string;
  subtitleKey: string;
}> = {
  success: {
    icon: '✓',
    iconBg: 'bg-gold/20 text-gold border border-gold/40',
    titleKey: 'return.success_title',
    subtitleKey: 'return.success_subtitle',
  },
  cash: {
    icon: '✓',
    iconBg: 'bg-gold/20 text-gold border border-gold/40',
    titleKey: 'return.cash_title',
    subtitleKey: 'return.cash_subtitle',
  },
  pending: {
    icon: '◷',
    iconBg: 'bg-gold-soft/15 text-gold-soft border border-gold-soft/30',
    titleKey: 'return.pending_title',
    subtitleKey: 'return.pending_subtitle',
  },
  failure: {
    icon: '×',
    iconBg: 'bg-bordeaux-light/20 text-bordeaux-light border border-bordeaux-light/40',
    titleKey: 'return.failure_title',
    subtitleKey: 'return.failure_subtitle',
  },
  checking: { icon: '…', iconBg: 'bg-gold/10 text-gold border border-gold/30', titleKey: 'return.checking_title', subtitleKey: 'return.checking_subtitle' },
  unverified: { icon: '!', iconBg: 'bg-gold/10 text-gold-soft border border-gold-soft/30', titleKey: 'return.unverified_title', subtitleKey: 'return.unverified_subtitle' },
};

function statusColor(status: OrderStatus['status']): string {
  switch (status) {
    case 'paid': return 'text-gold';
    case 'pending': return 'text-gold-soft';
    case 'failed':
    case 'cancelled': return 'text-bordeaux-light';
    case 'refunded': return 'text-cream/60';
    default: return 'text-cream';
  }
}
