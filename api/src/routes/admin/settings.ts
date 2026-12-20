import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../../db.js';
import { getExchangeRate, setExchangeRate, getExchangeRateMode, setExchangeRateMode, setExchangeRateFromAuto, getExchangeRateMarkupPercent, setExchangeRateMarkupPercent, getSameDayCutoff, setSameDayCutoff, getBookingHorizonMonths, setBookingHorizonMonths, getModifyWindow, setModifyWindow, getCancelWindow, setCancelWindow, getMaintenanceMode, setMaintenanceMode, getArchiveRetentionDays, setArchiveRetentionDays, getSupportWhatsapp, setSupportWhatsapp, getSellerKindBaseCommission, setSellerKindBaseCommission, getPaymentSwitches, setPaymentSwitches, getActiveSwitches, getConfiguredPaymentMethods, getEmailContacts, setEmailContacts } from '../../services/settings.js';
import { toPublicView } from '../../services/paymentMethodsLogic.js';
import { config } from '../../config.js';
import { logPaymentEvent } from '../../repos/orders.js';
import { fetchOficialVentaRate } from '../../services/exchangeRateSync.js';
import { refreshEmailContactsCache } from '../../services/email.js';
import { requireRole } from '../../middleware/requireAdmin.js';
import { getAbout, setAbout, getFaq, setFaq, getSellerFaq, setSellerFaq, getTerms, setTerms } from '../../services/content.js';
import { ALL_COMMISSION_KIND_KEYS } from '../../services/commission.js';

export const adminSettingsRouter = Router();

adminSettingsRouter.get('/', async (_req, res, next) => {
  try {
    const { rows } = await pool.query(`SELECT key, value, description, updated_at FROM settings ORDER BY key`);
    res.json({ data: rows });
  } catch (err) { next(err); }
});

// ─── Medios de pago online: interruptores globales ───
const paymentSwitchesSchema = z.object({
  mercadopago: z.boolean(),
  pix: z.boolean(),
  payway: z.boolean(),
});

async function paymentMethodsResponse() {
  const switches = await getPaymentSwitches();
  return {
    switches, configured: getConfiguredPaymentMethods(), public: toPublicView(await getActiveSwitches()),
    payway_mode: config.PAYWAY_MODE,
  };
}

adminSettingsRouter.get('/payment-methods', async (_req, res, next) => {
  try {
    res.json({ data: await paymentMethodsResponse() });
  } catch (err) { next(err); }
});

// Apagar un medio de pago frena la venta: no es una tarea de operador.
adminSettingsRouter.put('/payment-methods', requireRole('super_admin', 'admin'), async (req, res, next) => {
  try {
    const parsed = paymentSwitchesSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid input', details: parsed.error.flatten() });
    const before = await getPaymentSwitches();
    const error = await setPaymentSwitches(parsed.data);
    if (error) return res.status(400).json({ error });
    // Queda en la base quién cambió qué (los logs del servidor se borran a los 30 días).
    await logPaymentEvent(null, 'payment_methods_changed', null, {
      admin_email: req.admin?.email ?? null, antes: before, despues: parsed.data,
    });
    console.info(`[payment-methods] ${req.admin?.email ?? '?'} cambió los medios de pago: ${JSON.stringify(parsed.data)}`);
    res.json({ data: await paymentMethodsResponse() });
  } catch (err) { next(err); }
});

const rateSchema = z.object({ rate: z.number().positive() });

adminSettingsRouter.put('/exchange-rate', async (req, res, next) => {
  try {
    const parsed = rateSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid input', details: parsed.error.flatten() });
    await setExchangeRate(parsed.data.rate);
    const current = await getExchangeRate();
    res.json({ data: { rate: current } });
  } catch (err) { next(err); }
});

// ─── Modo de tipo de cambio: automático (dolarapi.com, oficial) o manual ───
const rateModeSchema = z.object({ mode: z.enum(['auto', 'manual']) });

adminSettingsRouter.get('/exchange-rate-mode', async (_req, res, next) => {
  try {
    res.json({ data: { mode: await getExchangeRateMode() } });
  } catch (err) { next(err); }
});

adminSettingsRouter.put('/exchange-rate-mode', async (req, res, next) => {
  try {
    const parsed = rateModeSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid input', details: parsed.error.flatten() });
    await setExchangeRateMode(parsed.data.mode);
    // Al activar "auto" refrescamos ya mismo — no tiene sentido dejar el valor viejo
    // hasta el próximo barrido de hasta 30 minutos.
    if (parsed.data.mode === 'auto') {
      const rate = await fetchOficialVentaRate();
      await setExchangeRateFromAuto(rate);
    }
    res.json({ data: { rate: await getExchangeRate(), mode: await getExchangeRateMode() } });
  } catch (err) { next(err); }
});

adminSettingsRouter.post('/exchange-rate/sync-now', async (_req, res, next) => {
  try {
    if ((await getExchangeRateMode()) !== 'auto') {
      return res.status(400).json({ error: 'El tipo de cambio está en modo manual. Activá "automático" para poder sincronizar.' });
    }
    const rate = await fetchOficialVentaRate();
    await setExchangeRateFromAuto(rate);
    res.json({ data: { rate: await getExchangeRate(), mode: await getExchangeRateMode() } });
  } catch (err) { next(err); }
});

// ─── Markup sobre el valor de dolarapi.com (solo aplica en modo auto) ─────
const rateMarkupSchema = z.object({ percent: z.number().min(-50).max(200) });

adminSettingsRouter.get('/exchange-rate-markup', async (_req, res, next) => {
  try {
    res.json({ data: { percent: await getExchangeRateMarkupPercent() } });
  } catch (err) { next(err); }
});

adminSettingsRouter.put('/exchange-rate-markup', async (req, res, next) => {
  try {
    const parsed = rateMarkupSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid input', details: parsed.error.flatten() });
    await setExchangeRateMarkupPercent(parsed.data.percent);
    res.json({ data: { rate: await getExchangeRate(), percent: await getExchangeRateMarkupPercent() } });
  } catch (err) { next(err); }
});

const cutoffSchema = z.object({ time: z.string().regex(/^\d{2}:\d{2}$/).nullable() });

adminSettingsRouter.get('/booking-cutoff', async (_req, res, next) => {
  try {
    const time = await getSameDayCutoff();
    res.json({ data: { time } });
  } catch (err) { next(err); }
});

adminSettingsRouter.put('/booking-cutoff', async (req, res, next) => {
  try {
    const parsed = cutoffSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid input', details: parsed.error.flatten() });
    await setSameDayCutoff(parsed.data.time);
    const time = await getSameDayCutoff();
    res.json({ data: { time } });
  } catch (err) { next(err); }
});

// ─── Horizonte de venta: hasta cuántos meses a futuro se puede reservar ───
const bookingHorizonSchema = z.object({ months: z.number().int().min(1).max(36).nullable() });

adminSettingsRouter.get('/booking-horizon', async (_req, res, next) => {
  try {
    res.json({ data: { months: await getBookingHorizonMonths() } });
  } catch (err) { next(err); }
});

adminSettingsRouter.put('/booking-horizon', async (req, res, next) => {
  try {
    const parsed = bookingHorizonSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid input', details: parsed.error.flatten() });
    await setBookingHorizonMonths(parsed.data.months);
    res.json({ data: { months: await getBookingHorizonMonths() } });
  } catch (err) { next(err); }
});

// ─── Anticipación mínima para modificar reservas ─────────
const operationCutoffSchema = z.object({ hours: z.number().int().min(1).max(720).nullable() });

adminSettingsRouter.get('/modify-window', async (_req, res, next) => {
  try {
    res.json({ data: { hours: await getModifyWindow() } });
  } catch (err) { next(err); }
});

adminSettingsRouter.put('/modify-window', async (req, res, next) => {
  try {
    const parsed = operationCutoffSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid input', details: parsed.error.flatten() });
    await setModifyWindow(parsed.data.hours);
    res.json({ data: { hours: await getModifyWindow() } });
  } catch (err) { next(err); }
});

// ─── Anticipación mínima para cancelar reservas ──────────
adminSettingsRouter.get('/cancel-window', async (_req, res, next) => {
  try {
    res.json({ data: { hours: await getCancelWindow() } });
  } catch (err) { next(err); }
});

adminSettingsRouter.put('/cancel-window', async (req, res, next) => {
  try {
    const parsed = operationCutoffSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid input', details: parsed.error.flatten() });
    await setCancelWindow(parsed.data.hours);
    res.json({ data: { hours: await getCancelWindow() } });
  } catch (err) { next(err); }
});

// ─── Retención en tabla principal antes del auto-archivado ───
const archiveRetentionSchema = z.object({ days: z.number().int().min(1).max(365).nullable() });

adminSettingsRouter.get('/archive-retention', async (_req, res, next) => {
  try {
    res.json({ data: { days: await getArchiveRetentionDays() } });
  } catch (err) { next(err); }
});

adminSettingsRouter.put('/archive-retention', async (req, res, next) => {
  try {
    const parsed = archiveRetentionSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid input', details: parsed.error.flatten() });
    await setArchiveRetentionDays(parsed.data.days);
    res.json({ data: { days: await getArchiveRetentionDays() } });
  } catch (err) { next(err); }
});

// ─── WhatsApp de contacto/soporte ─────────────────────────
const whatsappSchema = z.object({ number: z.string().regex(/^\d{10,15}$/, 'Solo dígitos, con código de país (ej: 5491132368312)') });

adminSettingsRouter.get('/support-whatsapp', async (_req, res, next) => {
  try {
    res.json({ data: { number: await getSupportWhatsapp() } });
  } catch (err) { next(err); }
});

adminSettingsRouter.put('/support-whatsapp', async (req, res, next) => {
  try {
    const parsed = whatsappSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid input', details: parsed.error.flatten() });
    await setSupportWhatsapp(parsed.data.number);
    res.json({ data: { number: await getSupportWhatsapp() } });
  } catch (err) { next(err); }
});

// ─── Emails: casilla de admin y reply-to ─────────────────
// Configurables desde el panel para poder cambiar el email de administración sin deploy
// (ver emailContactsLogic.ts). Campo vacío = usar el respaldo (variable de entorno).
const emailField = z.union([z.literal(''), z.string().trim().toLowerCase().email('Email inválido')]).nullable();
const emailContactsSchema = z.object({
  admin_notification_email: emailField,
  reply_to: emailField,
});

async function emailContactsPayload() {
  const stored = await getEmailContacts();
  const effective = await refreshEmailContactsCache();
  return {
    stored,
    effective: {
      admin_notification_email: effective.adminEmail,
      admin_source: effective.adminSource,
      reply_to: effective.replyTo,
      reply_to_source: effective.replyToSource,
    },
  };
}

adminSettingsRouter.get('/email-contacts', async (_req, res, next) => {
  try {
    res.json({ data: await emailContactsPayload() });
  } catch (err) { next(err); }
});

// Define a dónde llegan los avisos de ventas y de pagos a reconciliar: no lo puede cambiar un operator.
adminSettingsRouter.put('/email-contacts', requireRole('super_admin', 'admin'), async (req, res, next) => {
  try {
    const parsed = emailContactsSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Email inválido', details: parsed.error.flatten() });
    await setEmailContacts({
      admin_notification_email: parsed.data.admin_notification_email || null,
      reply_to: parsed.data.reply_to || null,
    });
    res.json({ data: await emailContactsPayload() });
  } catch (err) { next(err); }
});

// ─── Modo mantenimiento ──────────────────────────────────
adminSettingsRouter.get('/maintenance', async (_req, res, next) => {
  try {
    res.json({ data: { enabled: await getMaintenanceMode() } });
  } catch (err) { next(err); }
});

adminSettingsRouter.put('/maintenance', async (req, res, next) => {
  try {
    const parsed = z.object({ enabled: z.boolean() }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid input', details: parsed.error.flatten() });
    await setMaintenanceMode(parsed.data.enabled);
    res.json({ data: { enabled: await getMaintenanceMode() } });
  } catch (err) { next(err); }
});

// ─── Comisión base por perfil de vendedor ─────────────────
// Objeto con las 7 claves exactas (los 6 perfiles + "sin_especificar") -- se rechaza
// cualquier clave que no matchee la lista canónica, para no dejar filas fantasma que
// nunca terminan aplicándose a ningún vendedor real.
const sellerKindCommissionSchema = z.object(
  Object.fromEntries(ALL_COMMISSION_KIND_KEYS.map((k) => [k, z.number().min(0).max(100)])),
);

adminSettingsRouter.get('/seller-kind-commission', async (_req, res, next) => {
  try {
    res.json({ data: await getSellerKindBaseCommission() });
  } catch (err) { next(err); }
});

adminSettingsRouter.put('/seller-kind-commission', async (req, res, next) => {
  try {
    const parsed = sellerKindCommissionSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid input', details: parsed.error.flatten() });
    await setSellerKindBaseCommission(parsed.data);
    res.json({ data: await getSellerKindBaseCommission() });
  } catch (err) { next(err); }
});

// ─── Contenido: Nosotros ─────────────────────────────────
const aboutSchema = z.object({
  title_es: z.string().max(200),
  title_en: z.string().max(200),
  title_pt: z.string().max(200).default(''),
  body_es: z.string().max(20000),
  body_en: z.string().max(20000),
  body_pt: z.string().max(20000).default(''),
});

adminSettingsRouter.get('/content/about', async (_req, res, next) => {
  try {
    res.json({ data: await getAbout() });
  } catch (err) { next(err); }
});

adminSettingsRouter.put('/content/about', async (req, res, next) => {
  try {
    const parsed = aboutSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid input', details: parsed.error.flatten() });
    res.json({ data: await setAbout(parsed.data) });
  } catch (err) { next(err); }
});

// ─── Contenido: Términos y Condiciones ────────────────────
const termsSchema = z.object({
  title_es: z.string().max(200),
  title_en: z.string().max(200),
  title_pt: z.string().max(200).default(''),
  body_es: z.string().max(40000),
  body_en: z.string().max(40000),
  body_pt: z.string().max(40000).default(''),
});

adminSettingsRouter.get('/content/terms', async (_req, res, next) => {
  try {
    res.json({ data: await getTerms() });
  } catch (err) { next(err); }
});

adminSettingsRouter.put('/content/terms', async (req, res, next) => {
  try {
    const parsed = termsSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid input', details: parsed.error.flatten() });
    res.json({ data: await setTerms(parsed.data) });
  } catch (err) { next(err); }
});

// ─── Contenido: Preguntas Frecuentes ─────────────────────
const faqSchema = z.object({
  items: z.array(z.object({
    q_es: z.string().max(500),
    q_en: z.string().max(500),
    q_pt: z.string().max(500).default(''),
    a_es: z.string().max(5000),
    a_en: z.string().max(5000),
    a_pt: z.string().max(5000).default(''),
  })).max(100),
});

adminSettingsRouter.get('/content/faq', async (_req, res, next) => {
  try {
    res.json({ data: await getFaq() });
  } catch (err) { next(err); }
});

adminSettingsRouter.put('/content/faq', async (req, res, next) => {
  try {
    const parsed = faqSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid input', details: parsed.error.flatten() });
    res.json({ data: await setFaq(parsed.data.items) });
  } catch (err) { next(err); }
});

// ─── Contenido: Preguntas Frecuentes para Vendedores ─────────
const sellerFaqSchema = z.object({
  items: z.array(z.object({
    q_es: z.string().max(500),
    a_es: z.string().max(5000),
  })).max(100),
});

adminSettingsRouter.get('/content/seller-faq', async (_req, res, next) => {
  try {
    res.json({ data: await getSellerFaq() });
  } catch (err) { next(err); }
});

adminSettingsRouter.put('/content/seller-faq', async (req, res, next) => {
  try {
    const parsed = sellerFaqSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid input', details: parsed.error.flatten() });
    res.json({ data: await setSellerFaq(parsed.data.items) });
  } catch (err) { next(err); }
});
