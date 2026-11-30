import { pool } from '../db.js';
import { config } from '../config.js';
import {
  normalizeSwitches, validateSwitchChange, isCardCheckoutEnabled, effectiveSwitches,
  type ConfiguredMap, type OnlineMethod, type PaymentSwitches,
} from './paymentMethodsLogic.js';
import { isPaywayConfigured } from './payway.js';
import { applyMarkup, baseRateFromPayload, rateAfterMarkupChange } from './exchangeRateLogic.js';
import { isBeyondHorizon, isPastSameDayCutoff, horizonMessage, cutoffMessage } from './bookingWindowLogic.js';

const RATE_KEY = 'exchange_rate_usd_ars';
const RATE_DESCRIPTION = 'Tipo de cambio USD→ARS aplicado al cobrar con Mercado Pago.';

export type ExchangeRateMode = 'auto' | 'manual';

interface ExchangeRatePayload {
  // Tipo de cambio EFECTIVO -- el que se usa en todo el resto de la app (checkout,
  // órdenes, reducciones, etc.). En modo auto ya incluye el markup aplicado sobre
  // dolarapi.com; en modo manual es exactamente lo que cargó el admin.
  rate: number;
  updated_at: string;
  mode?: ExchangeRateMode;
  source?: 'manual' | 'dolarapi_oficial';
  // Solo relevante en modo auto: el valor crudo que devolvió dolarapi.com en el
  // último sync, antes de aplicar el markup. Se guarda para poder recalcular `rate`
  // al instante si el admin cambia el % de markup sin esperar al próximo sync.
  raw_rate?: number;
  // % que se suma al valor de dolarapi.com para tener un tipo de cambio propio
  // (competitivo/con impuestos propios cargados). Puede ser 0. No se aplica en modo
  // manual -- ahí el admin ya carga el valor final a mano.
  markup_percent?: number;
}

async function getExchangeRatePayload(): Promise<ExchangeRatePayload | null> {
  const { rows } = await pool.query<{ value: ExchangeRatePayload }>(
    `SELECT value FROM settings WHERE key = $1 LIMIT 1`,
    [RATE_KEY],
  );
  return rows[0]?.value ?? null;
}

async function saveExchangeRatePayload(payload: ExchangeRatePayload): Promise<void> {
  await pool.query(
    `INSERT INTO settings (key, value, description)
     VALUES ($1, $2::jsonb, $3)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
    [RATE_KEY, JSON.stringify(payload), RATE_DESCRIPTION],
  );
}

export async function getExchangeRate(): Promise<number> {
  const rate = (await getExchangeRatePayload())?.rate;
  if (typeof rate !== 'number' || rate <= 0) {
    throw new Error('Exchange rate USD→ARS not configured. Set "exchange_rate_usd_ars" in settings.');
  }
  return rate;
}

export async function getExchangeRateMode(): Promise<ExchangeRateMode> {
  return (await getExchangeRatePayload())?.mode ?? 'manual';
}

// Tipo de cambio SIN el markup del admin -- se usa exclusivamente para calcular la
// comisión del recomendador, para que el margen que la plataforma agrega sobre
// dolarapi.com (competitividad, impuestos propios, etc.) no termine repartiéndose
// también como comisión. En modo manual no existe el concepto de markup (el admin
// ya carga el valor final a mano), así que coincide con getExchangeRate().
export async function getBaseExchangeRate(): Promise<number> {
  const base = baseRateFromPayload(await getExchangeRatePayload());
  return base ?? getExchangeRate();
}

// Carga manual desde el admin: fija el valor y pasa a modo "manual" explícitamente
// (si estaba en automático, el próximo sync no lo pisa hasta que el admin reactive "auto").
// El markup configurado se conserva (sin aplicarse) para cuando vuelva a modo auto.
export async function setExchangeRate(rate: number): Promise<void> {
  if (rate <= 0) throw new Error('Exchange rate must be positive');
  const current = await getExchangeRatePayload();
  await saveExchangeRatePayload({
    rate, updated_at: new Date().toISOString(), mode: 'manual', source: 'manual',
    markup_percent: current?.markup_percent,
  });
}

// Cambia el modo sin tocar el valor actual (útil al togglear el switch en el admin).
export async function setExchangeRateMode(mode: ExchangeRateMode): Promise<void> {
  const current = await getExchangeRatePayload();
  await saveExchangeRatePayload({
    rate: current?.rate ?? 0,
    updated_at: current?.updated_at ?? new Date().toISOString(),
    mode,
    source: current?.source,
    raw_rate: current?.raw_rate,
    markup_percent: current?.markup_percent,
  });
}

// Usado únicamente por el sync automático (dolarapi.com) — nunca lo llama el admin
// directo. `rawRate` es el valor crudo de dolarapi.com; el `rate` EFECTIVO que se
// guarda (y que usa todo el resto de la app) ya incluye el markup configurado.
export async function setExchangeRateFromAuto(rawRate: number): Promise<void> {
  if (rawRate <= 0) throw new Error('Exchange rate must be positive');
  const current = await getExchangeRatePayload();
  const markupPercent = current?.markup_percent ?? 0;
  const rate = applyMarkup(rawRate, markupPercent);
  await saveExchangeRatePayload({
    rate, updated_at: new Date().toISOString(), mode: 'auto', source: 'dolarapi_oficial',
    raw_rate: rawRate, markup_percent: markupPercent,
  });
}

export async function getExchangeRateMarkupPercent(): Promise<number> {
  return (await getExchangeRatePayload())?.markup_percent ?? 0;
}

// Cambia el % de markup sobre dolarapi.com. Si ya estamos en modo auto y hay un
// raw_rate conocido del último sync, recalcula el `rate` EFECTIVO al instante con el
// nuevo % -- no hace falta esperar al próximo barrido de 30 minutos para que tome efecto.
export async function setExchangeRateMarkupPercent(percent: number): Promise<void> {
  const current = await getExchangeRatePayload();
  const rate = rateAfterMarkupChange(current, percent);
  await saveExchangeRatePayload({
    rate,
    updated_at: new Date().toISOString(),
    mode: current?.mode,
    source: current?.source,
    raw_rate: current?.raw_rate,
    markup_percent: percent,
  });
}

const CUTOFF_KEY = 'same_day_booking_cutoff';

export async function getSameDayCutoff(): Promise<string | null> {
  const { rows } = await pool.query<{ value: { time: string } }>(
    `SELECT value FROM settings WHERE key = $1 LIMIT 1`,
    [CUTOFF_KEY],
  );
  return rows[0]?.value?.time ?? null;
}

export async function setSameDayCutoff(time: string | null): Promise<void> {
  if (time === null) {
    await pool.query(`DELETE FROM settings WHERE key = $1`, [CUTOFF_KEY]);
    return;
  }
  await pool.query(
    `INSERT INTO settings (key, value, description)
     VALUES ($1, $2::jsonb, $3)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
    [
      CUTOFF_KEY,
      JSON.stringify({ time }),
      'Horario límite para aceptar reservas del mismo día (hora Buenos Aires, formato HH:MM).',
    ],
  );
}

// Pura, en exchangeRateLogic.ts (con tests). Se re-exporta acá por compatibilidad.
export { convertUsdToArs } from './exchangeRateLogic.js';

const MODIFY_CUTOFF_KEY = 'modify_window';
const CANCEL_CUTOFF_KEY = 'cancel_window';

export async function getModifyWindow(): Promise<number | null> {
  const { rows } = await pool.query<{ value: { hours: number } }>(
    `SELECT value FROM settings WHERE key = $1 LIMIT 1`,
    [MODIFY_CUTOFF_KEY],
  );
  return rows[0]?.value?.hours ?? null;
}

export async function setModifyWindow(hours: number | null): Promise<void> {
  if (hours === null) {
    await pool.query(`DELETE FROM settings WHERE key = $1`, [MODIFY_CUTOFF_KEY]);
    return;
  }
  await pool.query(
    `INSERT INTO settings (key, value, description)
     VALUES ($1, $2::jsonb, $3)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
    [MODIFY_CUTOFF_KEY, JSON.stringify({ hours }), 'Horas de anticipación mínima para modificar una reserva antes del servicio.'],
  );
}

export async function getCancelWindow(): Promise<number | null> {
  const { rows } = await pool.query<{ value: { hours: number } }>(
    `SELECT value FROM settings WHERE key = $1 LIMIT 1`,
    [CANCEL_CUTOFF_KEY],
  );
  return rows[0]?.value?.hours ?? null;
}

export async function setCancelWindow(hours: number | null): Promise<void> {
  if (hours === null) {
    await pool.query(`DELETE FROM settings WHERE key = $1`, [CANCEL_CUTOFF_KEY]);
    return;
  }
  await pool.query(
    `INSERT INTO settings (key, value, description)
     VALUES ($1, $2::jsonb, $3)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
    [CANCEL_CUTOFF_KEY, JSON.stringify({ hours }), 'Horas de anticipación mínima para cancelar una reserva antes del servicio.'],
  );
}

const BOOKING_HORIZON_KEY = 'booking_horizon_months';
const DEFAULT_BOOKING_HORIZON_MONTHS = 3;

// Hasta cuántos meses a futuro se puede reservar (checkout público, carga manual
// de admin/vendedor y reprogramación de reservas existentes respetan el mismo
// tope). null = sin fila configurada todavía → default; { months: null } = sin tope.
export async function getBookingHorizonMonths(): Promise<number | null> {
  const { rows } = await pool.query<{ value: { months: number | null } }>(
    `SELECT value FROM settings WHERE key = $1 LIMIT 1`,
    [BOOKING_HORIZON_KEY],
  );
  if (rows.length === 0) return DEFAULT_BOOKING_HORIZON_MONTHS;
  return rows[0].value?.months ?? null;
}

/**
 * Valida la ventana de venta de una fecha (ver bookingWindowLogic.ts): horizonte de meses y,
 * si `cutoff`, el horario límite del mismo día. Devuelve el error a responder o null.
 * El admin no pasa por el horario límite (carga reservas tarde a propósito), pero sí por el horizonte.
 */
export async function bookingWindowError(
  serviceDate: string,
  opts: { cutoff: boolean },
): Promise<{ status: number; message: string } | null> {
  const [months, cutoff] = await Promise.all([
    getBookingHorizonMonths(),
    opts.cutoff ? getSameDayCutoff() : Promise.resolve(null),
  ]);
  if (months != null && isBeyondHorizon(serviceDate, months)) {
    return { status: 400, message: horizonMessage(months) };
  }
  if (cutoff && isPastSameDayCutoff(serviceDate, cutoff)) {
    return { status: 409, message: cutoffMessage(cutoff) };
  }
  return null;
}

export async function setBookingHorizonMonths(months: number | null): Promise<void> {
  await pool.query(
    `INSERT INTO settings (key, value, description)
     VALUES ($1, $2::jsonb, $3)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
    [
      BOOKING_HORIZON_KEY,
      JSON.stringify({ months }),
      'Hasta cuántos meses a futuro se puede reservar (checkout público, carga manual y reprogramación). null = sin tope.',
    ],
  );
}

const MAINTENANCE_KEY = 'maintenance_mode';

export async function getMaintenanceMode(): Promise<boolean> {
  const { rows } = await pool.query<{ value: { enabled: boolean } }>(
    `SELECT value FROM settings WHERE key = $1 LIMIT 1`,
    [MAINTENANCE_KEY],
  );
  return rows[0]?.value?.enabled === true;
}

export async function setMaintenanceMode(enabled: boolean): Promise<void> {
  await pool.query(
    `INSERT INTO settings (key, value, description)
     VALUES ($1, $2::jsonb, $3)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
    [
      MAINTENANCE_KEY,
      JSON.stringify({ enabled }),
      'Modo mantenimiento: bloquea el acceso al sitio público cuando está activo.',
    ],
  );
}

const SUPPORT_WHATSAPP_KEY = 'support_whatsapp';

// Número de WhatsApp de contacto/soporte (solo dígitos, código de país incluido,
// ej: 5491132368312). Se usa en todo el contacto con nosotros de la app: el sitio
// público, el portal de vendedores y los emails de reservas.
export async function getSupportWhatsapp(): Promise<string | null> {
  const { rows } = await pool.query<{ value: { number: string } }>(
    `SELECT value FROM settings WHERE key = $1 LIMIT 1`,
    [SUPPORT_WHATSAPP_KEY],
  );
  return rows[0]?.value?.number ?? null;
}

export async function setSupportWhatsapp(number: string): Promise<void> {
  await pool.query(
    `INSERT INTO settings (key, value, description)
     VALUES ($1, $2::jsonb, $3)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
    [
      SUPPORT_WHATSAPP_KEY,
      JSON.stringify({ number }),
      'Número de WhatsApp de contacto/soporte (solo dígitos, con código de país). Usado en el sitio público, el portal de vendedores y los emails.',
    ],
  );
}

const EMAIL_CONTACTS_KEY = 'email_contacts';

// Casillas de los emails, editables desde el panel (ver emailContactsLogic.ts para la prioridad
// panel → variable de entorno). null = "no configurado en el panel, usar el respaldo".
export async function getEmailContacts(): Promise<{ admin_notification_email: string | null; reply_to: string | null }> {
  const { rows } = await pool.query<{ value: { admin_notification_email?: string | null; reply_to?: string | null } }>(
    `SELECT value FROM settings WHERE key = $1 LIMIT 1`,
    [EMAIL_CONTACTS_KEY],
  );
  const v = rows[0]?.value ?? {};
  return { admin_notification_email: v.admin_notification_email ?? null, reply_to: v.reply_to ?? null };
}

export async function setEmailContacts(input: { admin_notification_email: string | null; reply_to: string | null }): Promise<void> {
  await pool.query(
    `INSERT INTO settings (key, value, description)
     VALUES ($1, $2::jsonb, $3)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
    [
      EMAIL_CONTACTS_KEY,
      JSON.stringify(input),
      'Email de administración (avisos de ventas, cancelaciones y pagos a reconciliar) y casilla de respuesta (reply-to) de los emails.',
    ],
  );
}

const ARCHIVE_RETENTION_KEY = 'archive_retention_days';
const DEFAULT_ARCHIVE_RETENTION_DAYS = 5;

// Días que una orden cancelada/reintegrada/expirada/fallida permanece en la tabla
// principal antes de archivarse sola. `null` desactiva el auto-archivado (solo manual).
export async function getArchiveRetentionDays(): Promise<number | null> {
  const { rows } = await pool.query<{ value: { days: number | null } }>(
    `SELECT value FROM settings WHERE key = $1 LIMIT 1`,
    [ARCHIVE_RETENTION_KEY],
  );
  if (rows.length === 0) return DEFAULT_ARCHIVE_RETENTION_DAYS;
  return rows[0].value?.days ?? null;
}

export async function setArchiveRetentionDays(days: number | null): Promise<void> {
  await pool.query(
    `INSERT INTO settings (key, value, description)
     VALUES ($1, $2::jsonb, $3)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
    [
      ARCHIVE_RETENTION_KEY,
      JSON.stringify({ days }),
      'Días que una orden cancelada/reintegrada/expirada/fallida permanece en la tabla principal antes de archivarse sola. null = desactivado.',
    ],
  );
}

const SELLER_KIND_BASE_COMMISSION_KEY = 'seller_kind_base_commission';

// Comisión base (%) por perfil de vendedor -- ver api/src/services/commission.ts para
// cómo se combina con el ajuste de comisión del producto. Claves: los SELLER_KINDS del
// front (recepcion, choferes, guias, agencias, freelance, comercios) más 'sin_especificar'
// para vendedores con kind = NULL.
export async function getSellerKindBaseCommission(): Promise<Record<string, number>> {
  const { rows } = await pool.query<{ value: Record<string, number> }>(
    `SELECT value FROM settings WHERE key = $1 LIMIT 1`,
    [SELLER_KIND_BASE_COMMISSION_KEY],
  );
  return rows[0]?.value ?? {};
}

export async function setSellerKindBaseCommission(map: Record<string, number>): Promise<void> {
  await pool.query(
    `INSERT INTO settings (key, value, description)
     VALUES ($1, $2::jsonb, $3)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
    [
      SELLER_KIND_BASE_COMMISSION_KEY,
      JSON.stringify(map),
      'Comisión base (%) por perfil de vendedor. Se combina con el ajuste de comisión del producto (o su override puntual) para calcular la comisión final de cada venta.',
    ],
  );
}

// serviceDate: "YYYY-MM-DD" string or Date object (pg driver returns Date for date columns).
// Medianoche BsAs de esa fecha = 03:00 UTC del mismo día.
export function checkOperationWindow(
  hours: number | null,
  serviceDate: string | Date,
): { blocked: boolean; message?: string } {
  if (!hours) return { blocked: false };
  const dateStr = serviceDate instanceof Date ? serviceDate.toISOString().slice(0, 10) : serviceDate;
  const [y, m, d] = dateStr.split('-').map(Number);
  const serviceMidnightUtcMs = Date.UTC(y, m - 1, d, 3, 0, 0);
  const hoursUntilService = (serviceMidnightUtcMs - Date.now()) / (60 * 60 * 1000);
  if (hoursUntilService >= hours) return { blocked: false };
  const message = hoursUntilService < 0
    ? 'No se puede operar sobre una reserva cuyo servicio ya inició.'
    : `Esta operación requiere al menos ${hours} hs de anticipación al servicio (faltan ${hoursUntilService.toFixed(1)} hs).`;
  return { blocked: true, message };
}


// ─── Medios de pago online (interruptores globales) ──────
// El efectivo no está acá: es un permiso por vendedor (sellers.is_permanent).
const PAYMENT_METHODS_KEY = 'payment_methods';
const PAYMENT_CACHE_TTL_MS = 5_000;
let paymentSwitchesCache: { value: PaymentSwitches; expiresAt: number } | null = null;

export async function getPaymentSwitches(): Promise<PaymentSwitches> {
  if (paymentSwitchesCache && paymentSwitchesCache.expiresAt > Date.now()) return paymentSwitchesCache.value;
  const { rows } = await pool.query<{ value: unknown }>(
    `SELECT value FROM settings WHERE key = $1 LIMIT 1`,
    [PAYMENT_METHODS_KEY],
  );
  const value = normalizeSwitches(rows[0]?.value);
  paymentSwitchesCache = { value, expiresAt: Date.now() + PAYMENT_CACHE_TTL_MS };
  return value;
}

/** Qué medios tienen credenciales cargadas en el servidor (no dice si funcionan, solo si están). */
export function getConfiguredPaymentMethods(): ConfiguredMap {
  return {
    mercadopago: Boolean(config.MP_ACCESS_TOKEN),
    pix: Boolean(config.NAUTT_API_KEY),
    payway: isPaywayConfigured(),
  };
}

/** Interruptores que de verdad rigen el checkout (prendido y con credenciales). */
export async function getActiveSwitches(): Promise<PaymentSwitches> {
  return effectiveSwitches(await getPaymentSwitches(), getConfiguredPaymentMethods());
}

/** Checkout con tarjeta: alcanza con que Mercado Pago o Payway estén prendidos. */
export async function isCardCheckoutAvailable(): Promise<boolean> {
  return isCardCheckoutEnabled(await getActiveSwitches());
}

export async function isOnlineMethodEnabled(method: OnlineMethod): Promise<boolean> {
  return (await getActiveSwitches())[method];
}

/** Guarda los interruptores validando las reglas. Devuelve el error en español o null si guardó. */
export async function setPaymentSwitches(next: PaymentSwitches): Promise<string | null> {
  paymentSwitchesCache = null;
  const prev = await getPaymentSwitches();
  const error = validateSwitchChange(prev, next, getConfiguredPaymentMethods());
  if (error) return error;
  await pool.query(
    `INSERT INTO settings (key, value, description)
     VALUES ($1, $2::jsonb, $3)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
    [
      PAYMENT_METHODS_KEY,
      JSON.stringify(next),
      'Medios de pago online prendidos/apagados para todo el sitio (Mercado Pago, PIX, Payway).',
    ],
  );
  paymentSwitchesCache = null;
  return null;
}
