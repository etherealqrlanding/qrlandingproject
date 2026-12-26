import { todayInBuenosAires } from '../../services/bookingWindowLogic.js';
import { showAlreadyPassed, missingTransferHotel, cashToReturn, SHOW_PASSED_MESSAGE, TRANSFER_HOTEL_MESSAGE } from '../../services/orderChangeLogic.js';
import { Router } from 'express';
import { computeBookingTotals } from '../../services/bookingTotalsLogic.js';
import { isOperatingDay } from '../../services/operatingDayLogic.js';
import { z } from 'zod';
import QRCode from 'qrcode';
import type { PoolClient } from 'pg';
import { RouteValidationError } from '../../errors.js';
import { requireSeller } from '../../middleware/requireSeller.js';
import { requireTeamEnabled } from '../../middleware/requireTeamEnabled.js';
import { pool } from '../../db.js';
import { listSellerOrders } from '../../repos/sellers.js';
import {
  resolveSellerMember, requireMemberIfTeamExists, resolveMemberOrAdmin, findActiveSellerMember, requireAdminPin,
  getPinResetPreview, consumePinReset, getSellerAdminPinInfo, updateSellerAdminPin,
  getAdminPinResetPreview, consumeAdminPinReset, createAdminPinResetToken,
  requestOrderAttribution, listPendingAttributionRequests, resolveAttributionRequest,
  clearPendingAttributionRequests, getTeamMode, getSellerPeriodStats,
} from '../../repos/sellerMembers.js';
import { sellerMembersRouter } from './members.js';
import { sellerBrandingRouter } from './branding.js';
import { supabaseAdmin } from '../../services/supabase.js';
import { config } from '../../config.js';
import { sendSellerPasswordReset, sendCashOrderNotifications, sendCashCollectedNotifications, sendOrderIncreasedNotifications, sendOrderModifiedNotifications, sendCashAddonPendingNotifications, sendFreeOrderUpdateNotifications, sendSellerCancelledNotifications, sendOrderRescheduledNotifications, sendPaymentLinkEmail, sendSellerAdminPinReset } from '../../services/email.js';
import { computeOrderReduction, type OrderReductionSnapshot } from '../../services/orderReduction.js';
import { recomputeCashCommission, netUnitsFromRow } from '../../services/orderCommission.js';
import { createCashAddonForOrder } from '../../services/orderAddon.js';
import { listPendingAddonsByOrderPublicId, getAddonForAction, applyAddonPayment, cancelAddon, cancelPendingAddonsForOrder, assertNoPendingAddon, paidAddonsUsd } from '../../repos/addons.js';
import { addConnection, removeConnection } from '../../services/sseNotifier.js';
import { touchSellerLastSeen } from '../../services/sellerPresence.js';
import { createPixCharge } from '../../services/nautt.js';
import { createOrderCardLink } from '../../services/cardCharge.js';
import { ORDER_LINK_EXPIRY_HOURS } from '../../services/paymentWindows.js';
import { getExchangeRate, getBaseExchangeRate, getExchangeRateMode, convertUsdToArs, getModifyWindow, getCancelWindow, getSameDayCutoff, getArchiveRetentionDays, checkOperationWindow, getSellerKindBaseCommission, isOnlineMethodEnabled, isCardCheckoutAvailable, bookingWindowError } from '../../services/settings.js';
import { computeEffectiveCommissionPercentForCatalog, NULL_KIND_BUCKET } from '../../services/commission.js';
import { createPendingOrder, failOrderWithoutCharge, setOrderPixCharge, logPaymentEvent, applyOrderReduction, listSellerArchive, restoreFromSellerArchive, archiveBySeller, ConcurrentModificationError, updateTransferHotel } from '../../repos/orders.js';
import { getQrScans } from '../../repos/sellerQrScans.js';
import { getSellerMonthSummary, getSellerAccount, getSellerAccountOrders } from '../../repos/sellerAccount.js';
import { getSellerFaq } from '../../services/content.js';
import { listNotifications, markAllRead, getUnreadCount, deleteNotification, notifyAdminsNewOrderPaid } from '../../repos/notifications.js';
import { checkSingleDateAvailability, checkAvailabilityTxLocked } from '../../repos/availability.js';
import { authLimiter, pinLimiter } from '../../middleware/rateLimit.js';
import { createResetThrottle } from '../../services/resetThrottleLogic.js';
import { planReschedule, moveOrderDate, type DatePlan } from '../../repos/reschedule.js';
import { logDateChange } from '../../repos/reschedule.js';
import { announceAddonClosed } from '../../services/addonClosed.js';
import { buildPortalAuthLink } from '../../services/authLinkLogic.js';
import { sellerQrUrl } from '../../services/sellerQrLogic.js';
import { attachBreakdowns } from '../../services/eventBreakdown.js';
import { sellerPushRouter } from '../push.js';

export const sellerRouter = Router();

// ─── Rutas públicas (sin auth) ────────────────────────────
// POST /api/seller/auth/forgot-password
// Genera un link de recovery y lo envía por email. Siempre responde 200
// para no revelar si el email existe o no.
const forgotPasswordSchema = z.object({ email: z.string().email() });

const resetThrottle = createResetThrottle();

sellerRouter.post('/auth/forgot-password', authLimiter, async (req, res, next) => {
  try {
    const parsed = forgotPasswordSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Email inválido' });

    const email = parsed.data.email.trim().toLowerCase();

    // Respuesta inmediata y genérica: la demora no debe delatar si el email está registrado.
    res.json({ data: { ok: true } });

    if (!resetThrottle.allow(email)) return;
    try {
      const { rows } = await pool.query(
        `SELECT id, name, supabase_user_id FROM sellers WHERE LOWER(contact_email) = $1 AND is_active = true LIMIT 1`,
        [email],
      );
      const seller = rows[0] as { id: number; name: string; supabase_user_id: string | null } | undefined;
      if (!seller?.supabase_user_id) return;
      const portalUrl = `${config.WEB_ORIGIN.replace(/\/$/, '')}/seller/login`;
      const { data: linkData, error: linkError } = await supabaseAdmin.auth.admin.generateLink({
        type: 'recovery',
        email,
        options: { redirectTo: portalUrl },
      });
      // Un recomendador activo con portal que no recibe el link suele ser un email de contacto distinto del de su
      // cuenta de acceso: queda en el log para que se pueda diagnosticar (reenviar la invitación lo sincroniza).
      if (linkError || !linkData) {
        console.warn(`[seller forgot-password] no se pudo generar el link (recomendador #${seller.id}):`, linkError?.message ?? 'sin datos');
        return;
      }
      await sendSellerPasswordReset(seller.name, email, buildPortalAuthLink(portalUrl, linkData.properties))
        .catch((e) => console.warn('[forgot-password] email send failed:', e));
    } catch (e) {
      console.warn('[seller forgot-password] falló el proceso:', e);
    }
  } catch (err) { next(err); }
});

// GET /api/seller/members/reset-pin/:token — preview del token (nombre, para el saludo)
sellerRouter.get('/members/reset-pin/:token', async (req, res, next) => {
  try {
    const token = req.params.token;
    if (!/^[0-9a-f-]{36}$/i.test(token)) return res.status(400).json({ error: 'Token inválido' });
    const preview = await getPinResetPreview(token);
    if (!preview) return res.status(410).json({ error: 'Este link venció o ya se usó. Pedí uno nuevo.' });
    res.json({ data: { member_name: preview.memberName } });
  } catch (err) { next(err); }
});

// POST /api/seller/members/reset-pin/:token — setea el PIN nuevo y consume el token
const resetPinSchema = z.object({ new_pin: z.string().regex(/^\d{4,6}$/, 'El PIN debe tener entre 4 y 6 dígitos') });

sellerRouter.post('/members/reset-pin/:token', authLimiter, async (req, res, next) => {
  try {
    const token = req.params.token;
    if (!/^[0-9a-f-]{36}$/i.test(token)) return res.status(400).json({ error: 'Token inválido' });
    const parsed = resetPinSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Datos inválidos', details: parsed.error.flatten() });

    const ok = await consumePinReset(token, parsed.data.new_pin);
    if (!ok) return res.status(410).json({ error: 'Este link venció o ya se usó. Pedí uno nuevo.' });
    res.json({ data: { ok: true } });
  } catch (err) { next(err); }
});

// GET /api/seller/admin-pin/reset-pin/:token — igual que arriba, pero para el PIN de
// administrador de la cuenta (no un seller_member puntual).
sellerRouter.get('/admin-pin/reset-pin/:token', async (req, res, next) => {
  try {
    const token = req.params.token;
    if (!/^[0-9a-f-]{36}$/i.test(token)) return res.status(400).json({ error: 'Token inválido' });
    const preview = await getAdminPinResetPreview(token);
    if (!preview) return res.status(410).json({ error: 'Este link venció o ya se usó. Pedí uno nuevo.' });
    res.json({ data: { seller_name: preview.sellerName } });
  } catch (err) { next(err); }
});

// POST /api/seller/admin-pin/reset-pin/:token — setea el PIN de administrador nuevo
sellerRouter.post('/admin-pin/reset-pin/:token', authLimiter, async (req, res, next) => {
  try {
    const token = req.params.token;
    if (!/^[0-9a-f-]{36}$/i.test(token)) return res.status(400).json({ error: 'Token inválido' });
    const parsed = resetPinSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Datos inválidos', details: parsed.error.flatten() });

    const ok = await consumeAdminPinReset(token, parsed.data.new_pin);
    if (!ok) return res.status(410).json({ error: 'Este link venció o ya se usó. Pedí uno nuevo.' });
    res.json({ data: { ok: true } });
  } catch (err) { next(err); }
});

// GET /api/seller/me/notifications/stream — SSE push en tiempo real
// Auth: token en query param (EventSource no admite headers custom), validado acá mismo.
// Va ANTES de requireSeller: declarada después, el middleware la rechazaba siempre por
// falta del header Authorization y el portal nunca recibía avisos en vivo (en prod hasta
// el 2026-12-07: 401 cada 6 s por cada portal abierto, solo andaba el sondeo de respaldo).
sellerRouter.get('/me/notifications/stream', async (req, res, next) => {
  try {
    const token = typeof req.query.token === 'string' ? req.query.token.trim() : null;
    if (!token) return res.status(401).json({ error: 'Missing token' });

    const { data: userData, error } = await supabaseAdmin.auth.getUser(token);
    if (error || !userData?.user) return res.status(401).end();

    const { rows } = await pool.query<{ id: number }>(
      `SELECT id FROM sellers WHERE supabase_user_id = $1 AND is_active = TRUE LIMIT 1`,
      [userData.user.id],
    );
    if (!rows[0]) return res.status(403).end();
    const sellerId = rows[0].id;

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();

    // Heartbeat cada 25s para mantener la conexión viva
    const heartbeat = setInterval(() => {
      try { res.write(': heartbeat\n\n'); } catch { /* cliente desconectado */ }
    }, 25_000);

    addConnection(sellerId, res);
    // Última conexión (ficha del admin): al abrir el portal y al cerrarlo, así "Última conexión" es la hora en que se fue.
    touchSellerLastSeen(sellerId, true);

    req.on('close', () => {
      clearInterval(heartbeat);
      removeConnection(sellerId, res);
      touchSellerLastSeen(sellerId, true);
    });
  } catch (err) { next(err); }
});

// ─── Rutas protegidas ─────────────────────────────────────
sellerRouter.use(requireSeller);

// Freno de fuerza bruta sobre PIN (propio o de administrador): la sesión de este
// portal es de la CUENTA, compartida por todo el equipo, no personal por login — así
// que nada más impide probar PINs en secuencia salvo esto. Solo en mutaciones (los
// GET no validan PIN, no hace falta limitarlos y así no se traba el uso normal de
// recargar/listar). Cubre también /me/members más abajo, montado después de esto.
sellerRouter.use((req, res, next) => {
  if (req.method === 'GET') return next();
  return pinLimiter(req, res, next);
});

// Mi equipo: sub-vendedores (ej. conserjes) que comparten mi código/QR. Alta/baja y
// stats de "quién vendió qué" dentro de mi cuenta — solo trazabilidad interna, no
// afecta comisión ni liquidación (esas siguen siendo 100% a nivel de este vendedor).
// Requiere que el admin haya habilitado la función para esta cuenta (team_enabled).
sellerRouter.use('/me/members', requireTeamEnabled, sellerMembersRouter);

// Avisos push en el celular: alta/baja de este dispositivo.
sellerRouter.use('/me/push', sellerPushRouter);

// Personalización de la landing pública (logo/lema/teléfono) — solo si el admin lo habilitó.
sellerRouter.use('/me/branding', sellerBrandingRouter);

// PIN de administrador (visible como "ADMIN" en Mi equipo, ver SellerTeamSection):
// autogestión de quien YA lo tiene — cambiar el PIN o cargar/editar el email de
// contacto. Si lo pierde del todo, puede pedir el reset por email más abajo
// (POST /me/admin-pin/forgot-pin) siempre que ya tenga un email cargado — si no,
// sigue siendo cosa nuestra (super_admin) desde el panel interno.
sellerRouter.get('/me/admin-pin', requireTeamEnabled, async (req, res, next) => {
  try {
    res.json({ data: await getSellerAdminPinInfo(req.seller!.sellerId) });
  } catch (err) { next(err); }
});

const updateAdminPinSchema = z.object({
  pin: z.string().regex(/^\d{4,6}$/, 'El PIN debe tener entre 4 y 6 dígitos').optional(),
  email: z.string().trim().email().max(160).optional().nullable(),
  current_pin: z.string().regex(/^\d{4,6}$/).optional(),
});

sellerRouter.patch('/me/admin-pin', requireTeamEnabled, async (req, res, next) => {
  try {
    const parsed = updateAdminPinSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Datos inválidos', details: parsed.error.flatten() });
    if (parsed.data.pin === undefined && parsed.data.email === undefined) {
      return res.status(400).json({ error: 'Nada para actualizar' });
    }
    const result = await updateSellerAdminPin(req.seller!.sellerId, parsed.data);
    if (!result.ok) return res.status(result.httpStatus).json({ error: result.error });
    res.json({ data: result.info });
  } catch (err) { next(err); }
});

// POST /me/admin-pin/forgot-pin — pide el reset del PIN de administrador. Interno:
// exige estar logueado en esta cuenta (requireSeller) Y saber el email exacto que
// tenemos cargado en admin_pin_email — mismo criterio que POST /me/members/:id/forgot-pin.
const adminPinForgotSchema = z.object({ email: z.string().trim().email() });

sellerRouter.post('/me/admin-pin/forgot-pin', authLimiter, requireTeamEnabled, async (req, res, next) => {
  try {
    const parsed = adminPinForgotSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Email inválido' });

    const { rows } = await pool.query<{ name: string; admin_pin_email: string | null }>(
      `SELECT name, admin_pin_email FROM sellers WHERE id = $1 LIMIT 1`,
      [req.seller!.sellerId],
    );
    const seller = rows[0];
    if (!seller?.admin_pin_email || seller.admin_pin_email.toLowerCase() !== parsed.data.email.trim().toLowerCase()) {
      return res.status(400).json({ error: 'Ese no es el email que tenemos registrado para el PIN de administrador.' });
    }

    const token = await createAdminPinResetToken(req.seller!.sellerId);
    const link = `${config.WEB_ORIGIN.replace(/\/$/, '')}/reset-admin-pin/${token}`;
    sendSellerAdminPinReset(seller.name, seller.admin_pin_email, link)
      .catch((e) => console.warn('[admin-pin forgot-pin] email send failed:', e));

    res.json({ data: { ok: true } });
  } catch (err) { next(err); }
});

// GET /api/seller/me — perfil del vendedor + stats agregados
sellerRouter.get('/me', async (req, res, next) => {
  try {
    const { rows } = await pool.query(
      `SELECT
         s.id, s.code, s.alias, s.name, s.contact_email, s.contact_phone, s.kind,
         s.is_permanent, s.card_enabled, s.team_pin_required,
         s.landing_customization_enabled, s.logo_url, s.tagline, s.public_phone,
         s.whatsapp_button_enabled,
         COALESCE(stats.orders_paid, 0)::int       AS orders_paid,
         COALESCE(stats.revenue_paid_usd, 0)::float AS revenue_paid_usd,
         COALESCE(stats.revenue_paid_ars, 0)::float AS revenue_paid_ars,
         COALESCE(stats.commission_earned_usd, 0)::float AS commission_earned_usd,
         COALESCE(stats.commission_earned_ars, 0)::float AS commission_earned_ars,
         COALESCE(stats.commission_paid_usd, 0)::float   AS commission_paid_usd,
         COALESCE(stats.commission_paid_ars, 0)::float   AS commission_paid_ars,
         COALESCE(stats.commission_pending_usd, 0)::float AS commission_pending_usd,
         COALESCE(stats.commission_pending_ars, 0)::float AS commission_pending_ars,
         COALESCE(stats.net_pending_settlement_usd, 0)::float AS net_pending_settlement_usd,
         COALESCE(stats.net_pending_settlement_ars, 0)::float AS net_pending_settlement_ars,
         COALESCE(notifs.unread_count, 0)::int AS unread_notifications,
         s.team_enabled
       FROM sellers s
       LEFT JOIN LATERAL (
         SELECT
           COUNT(*) FILTER (WHERE o.status = 'paid') AS orders_paid,
           -- Facturación y comisión: SOLO online (tarjeta y PIX: nosotros cobramos y le liquidamos). En efectivo (pago manual) el
           -- vendedor cobra el monto que decide y no lo trazamos: solo nos importa el
           -- neto a rendir (net_pending_settlement, abajo). Ver migración 016 / feature
           -- de monto abierto en efectivo.
           SUM(o.total_usd) FILTER (WHERE o.status = 'paid' AND o.payment_method IN ('mercadopago', 'pix')) AS revenue_paid_usd,
           SUM(o.total_ars) FILTER (WHERE o.status = 'paid' AND o.payment_method IN ('mercadopago', 'pix')) AS revenue_paid_ars,
           SUM(a.commission_amount_usd) FILTER (WHERE o.status = 'paid' AND o.payment_method IN ('mercadopago', 'pix')) AS commission_earned_usd,
           SUM(a.commission_amount_ars) FILTER (WHERE o.status = 'paid' AND o.payment_method IN ('mercadopago', 'pix')) AS commission_earned_ars,
           -- MP: comisión que ya te liquidamos
           SUM(a.commission_amount_usd) FILTER (
             WHERE o.payment_method IN ('mercadopago', 'pix') AND a.paid_to_seller_at IS NOT NULL
           ) AS commission_paid_usd,
           SUM(a.commission_amount_ars) FILTER (
             WHERE o.payment_method IN ('mercadopago', 'pix') AND a.paid_to_seller_at IS NOT NULL
           ) AS commission_paid_ars,
           -- MP: comisión que te debemos liquidar (pendiente)
           SUM(a.commission_amount_usd) FILTER (
             WHERE o.status = 'paid' AND o.payment_method IN ('mercadopago', 'pix') AND a.paid_to_seller_at IS NULL
           ) AS commission_pending_usd,
           SUM(a.commission_amount_ars) FILTER (
             WHERE o.status = 'paid' AND o.payment_method IN ('mercadopago', 'pix') AND a.paid_to_seller_at IS NULL
           ) AS commission_pending_ars,
           -- Efectivo: neto que tenés que rendirnos (pendiente)
           SUM(COALESCE(a.net_total_usd_snapshot, o.total_usd - a.commission_amount_usd)) FILTER (
             WHERE o.status = 'paid' AND o.payment_method = 'cash' AND a.net_settled_at IS NULL
           ) AS net_pending_settlement_usd,
           SUM(COALESCE(a.net_total_usd_snapshot * o.exchange_rate_used, o.total_ars - a.commission_amount_ars)) FILTER (
             WHERE o.status = 'paid' AND o.payment_method = 'cash' AND a.net_settled_at IS NULL
           ) AS net_pending_settlement_ars
         FROM order_attributions a
         JOIN orders o ON o.id = a.order_id
        WHERE a.seller_id = s.id
       ) stats ON TRUE
       LEFT JOIN LATERAL (
         SELECT COUNT(*) AS unread_count
           FROM seller_notifications
          WHERE seller_id = s.id AND read_at IS NULL
       ) notifs ON TRUE
      WHERE s.id = $1`,
      [req.seller!.sellerId],
    );
    const row = rows[0];
    if (!row) return res.status(404).json({ error: 'Not found' });
    // Comisión base del perfil (kind) del vendedor -- ya no un número manual por
    // vendedor, sino el que configura el admin por perfil. La comisión EFECTIVA de
    // una venta puntual puede variar según el tier/servicio (ver GET /me/options-commission).
    const baseCommissions = await getSellerKindBaseCommission();
    const baseCommissionPercent = baseCommissions[row.kind ?? NULL_KIND_BUCKET] ?? 10;
    res.json({ data: { ...row, base_commission_percent: baseCommissionPercent } });
  } catch (err) { next(err); }
});

// GET /me/options-commission — comisión EFECTIVA de cada tier/servicio activo del
// catálogo para el perfil de este vendedor (base del perfil + ajuste del tier, o su
// override puntual). Es lo que se muestra en el catálogo del portal ANTES de elegir
// qué vender -- separado del catálogo público (GET /api/products), que nunca debe
// filtrar esta info.
sellerRouter.get('/me/options-commission', async (req, res, next) => {
  try {
    const { rows } = await pool.query<{ kind: string | null }>(
      `SELECT kind FROM sellers WHERE id = $1 LIMIT 1`,
      [req.seller!.sellerId],
    );
    const percents = await computeEffectiveCommissionPercentForCatalog(rows[0]?.kind ?? null);
    res.json({ data: percents });
  } catch (err) { next(err); }
});

const periodStatsSchema = z.object({
  member_id: z.coerce.number().int().positive().optional(),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

// GET /me/stats — mismo set de métricas que GET /me (facturación/comisión/neto a
// rendir), pero recortable por sub-vendedor (member_id) y/o por período (from/to).
// Usado por el dashboard de estadísticas de "Mi equipo" (SellerTeamStats.tsx) para
// tanto la vista de toda la cuenta como el desglose por persona — sin filtros, da
// exactamente lo mismo que los campos de GET /me. Sin chequeo de PIN acá a
// propósito: el gate de "quién puede ver a quién" es enteramente de frontend (ver
// TeamStatsGate.tsx), mismo criterio que el resto del sistema de PIN de esta app.
sellerRouter.get('/me/stats', async (req, res, next) => {
  try {
    const parsed = periodStatsSchema.safeParse(req.query);
    if (!parsed.success) return res.status(400).json({ error: 'Parámetros inválidos' });
    const { member_id, from, to } = parsed.data;
    const stats = await getSellerPeriodStats(req.seller!.sellerId, { memberId: member_id, from, to });
    res.json({ data: stats });
  } catch (err) { next(err); }
});

// GET /api/seller/me/orders — ventas atribuidas al vendedor
sellerRouter.get('/me/orders', async (req, res, next) => {
  try {
    const rawStatus = typeof req.query.status === 'string' ? req.query.status : undefined;
    // "Cobradas"/"Rendidas" no son valores reales de orders.status (son derivados de
    // net_settled_at, solo para efectivo) -- traducirlos al filtro dedicado en vez de
    // mandarlos como si fueran el estado real, que nunca matchea nada.
    const cashSettlement = rawStatus === 'collected' || rawStatus === 'settled' ? rawStatus : undefined;
    const status = cashSettlement ? undefined : rawStatus;
    const rows = await listSellerOrders(req.seller!.sellerId, { status, cashSettlement, hideAutoArchived: true });
    // El vendedor no ve links de Mercado Pago (ni para vender ni para reenviar).
    const sanitized = rows.map(({ mp_init_point: _mp_init_point, ...rest }) => rest);
    res.json({ data: sanitized });
  } catch (err) { next(err); }
});

// GET /api/seller/me/month-summary — Resumen: ganancia del mes, y del anterior para comparar
sellerRouter.get('/me/month-summary', async (req, res, next) => {
  try { res.json({ data: await getSellerMonthSummary(req.seller!.sellerId) }); } catch (err) { next(err); }
});

// GET /api/seller/me/qr-scans — Resumen: escaneos del QR por día (toda la cuenta)
sellerRouter.get('/me/qr-scans', async (req, res, next) => {
  try { res.json({ data: await getQrScans(req.seller!.sellerId) }); } catch (err) { next(err); }
});

// GET /api/seller/me/account — Mi cuenta: a cobrar, cobrado e historial (incentivos y rendiciones)
sellerRouter.get('/me/account', async (req, res, next) => {
  try { res.json({ data: await getSellerAccount(req.seller!.sellerId) }); } catch (err) { next(err); }
});

const accountOrdersSchema = z.object({
  concept: z.enum(['incentivo', 'rendicion']),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), // sin fecha: los incentivos a cobrar
}).refine((q) => q.concept === 'incentivo' || q.date != null);

// GET /api/seller/me/account/orders — reservas incluidas en una fila del historial
sellerRouter.get('/me/account/orders', async (req, res, next) => {
  try {
    const parsed = accountOrdersSchema.safeParse(req.query);
    if (!parsed.success) return res.status(400).json({ error: 'Parámetros inválidos' });
    res.json({ data: await getSellerAccountOrders(req.seller!.sellerId, parsed.data.concept, parsed.data.date ?? null) });
  } catch (err) { next(err); }
});

// GET /api/seller/me/commissions — historial de liquidaciones (agrupado por fecha de pago)
// La web usa /me/account desde el 25/12; estas dos quedan para los portales que sigan abiertos con la versión anterior.
sellerRouter.get('/me/commissions', async (req, res, next) => {
  try {
    const { rows } = await pool.query(
      `SELECT
         to_char(DATE(a.paid_to_seller_at AT TIME ZONE 'America/Argentina/Buenos_Aires'), 'YYYY-MM-DD') AS paid_date,
         COUNT(*)::int                       AS orders_count,
         SUM(a.commission_amount_usd)::float AS total_usd,
         SUM(a.commission_amount_ars)::float AS total_ars
       FROM order_attributions a
       JOIN orders o ON o.id = a.order_id
      WHERE a.seller_id = $1
        -- Lo liquidado es plata que ya se le pagó: se ve aunque la orden se haya
        -- reintegrado después (antes desaparecía y el total liquidado cambiaba).
        AND a.paid_to_seller_at IS NOT NULL
      GROUP BY DATE(a.paid_to_seller_at AT TIME ZONE 'America/Argentina/Buenos_Aires')
      ORDER BY paid_date DESC`,
      [req.seller!.sellerId],
    );
    res.json({ data: rows });
  } catch (err) { next(err); }
});

// ─── POST /api/seller/me/checkout ────────────────────────
// El vendedor registra una reserva en nombre de un pasajero.
// Usa su propio código como ref_code y marca utm_source='seller_portal'.
// El pago en efectivo no requiere is_permanent (el vendedor está presente).
const sellerCheckoutSchema = z.object({
  option_id: z.number().int().positive(),
  service_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'service_date must be YYYY-MM-DD'),
  adults: z.number().int().min(1).max(20),
  children: z.number().int().min(0).max(20),
  infants: z.number().int().min(0).max(20).optional(),
  customer: z.object({
    name: z.string().min(2).max(120),
    email: z.string().email().max(160),
    phone: z.string().max(40).optional().nullable(),
    nationality: z.string().min(1, 'La nacionalidad es obligatoria').max(80),
    dni: z.string().max(40).optional().nullable(),
  }),
  payment_method: z.enum(['mercadopago', 'cash', 'pix']),
  transfer_qty: z.number().int().min(0).max(40).optional(),
  transfer_hotel: z.string().max(200).optional().nullable(),
  transfer_room: z.string().max(80).optional().nullable(),
  transfer_zone: z.enum(['centro', 'palermo']).optional(),
  // Sub-vendedor (ej. conserje) que cerró esta venta puntual dentro de mi cuenta —
  // opcional, solo aplica si tengo equipo cargado. Requiere su PIN como firma.
  seller_member_id: z.number().int().positive().optional(),
  seller_member_pin: z.string().regex(/^\d{4,6}$/).optional(),
});

sellerRouter.post('/me/checkout', async (req, res, next) => {
  try {
    const parsed = sellerCheckoutSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid input', details: parsed.error.flatten() });
    }
    const input = parsed.data;

    // Obtener datos del vendedor autenticado
    const { rows: sellerRows } = await pool.query<{ id: number; code: string; name: string; is_permanent: boolean; card_enabled: boolean }>(
      `SELECT id, code, name, is_permanent, card_enabled FROM sellers WHERE id = $1 AND is_active = TRUE LIMIT 1`,
      [req.seller!.sellerId],
    );
    const seller = sellerRows[0];
    if (!seller) return res.status(403).json({ error: 'Vendedor no encontrado o inactivo' });

    let sellerMemberId: number | null = null;
    let sellerMemberName: string | null = null;
    if (input.seller_member_id != null) {
      const { pinRequired } = await getTeamMode(seller.id);
      if (!pinRequired) {
        const member = await findActiveSellerMember(seller.id, input.seller_member_id);
        if (!member) return res.status(404).json({ error: 'No encontramos a esa persona en tu equipo.' });
        sellerMemberId = member.id;
        sellerMemberName = member.name;
      } else {
        if (!input.seller_member_pin) {
          return res.status(400).json({ error: 'Ingresá el PIN de la persona que cerró la venta.' });
        }
        const resolved = await resolveSellerMember(seller.id, input.seller_member_id, input.seller_member_pin);
        if (!resolved.ok) return res.status(resolved.httpStatus).json({ error: resolved.error });
        sellerMemberId = resolved.memberId;
        sellerMemberName = resolved.memberName;
      }
    }

    // Pago en efectivo solo permitido para vendedores permanentes (is_permanent = true)
    if (input.payment_method === 'cash' && !seller.is_permanent) {
      return res.status(403).json({
        error: 'Tu perfil no tiene habilitado el cobro en efectivo. Usá tarjeta para procesar el pago.',
      });
    }
    // Tarjeta (Mercado Pago/Pix) deshabilitada para esta cuenta -- lo apaga solo el
    // admin de la plataforma.
    if ((input.payment_method === 'mercadopago' || input.payment_method === 'pix') && !seller.card_enabled) {
      return res.status(403).json({
        error: 'Tu perfil no tiene habilitado el cobro con tarjeta. Usá pago manual para procesar la reserva.',
      });
    }
    // Interruptor global del medio, que maneja el admin de la plataforma.
    if ((input.payment_method === 'mercadopago' || input.payment_method === 'pix')
        && !(input.payment_method === 'pix' ? await isOnlineMethodEnabled('pix') : await isCardCheckoutAvailable())) {
      return res.status(403).json({
        error: 'Ese medio de pago está desactivado en este momento. Elegí otro para procesar la reserva.',
      });
    }

    // Cargar opción + producto (incluye netos para calcular la comisión en efectivo)
    const { rows: optionRows } = await pool.query<{
      id: number; product_id: number;
      name_es: string; name_en: string;
      price_adult_usd: string; price_child_usd: string | null;
      transfer_mode: 'none' | 'optional' | 'included';
      transfer_price_usd: string; transfer_price_usd_palermo: string | null;
      net_price_adult_usd: string | null; net_price_child_usd: string | null;
      net_transfer_price_usd: string | null; net_transfer_price_usd_palermo: string | null; net_price_currency: string;
      net_price_adult_ars: string | null; net_price_child_ars: string | null;
      net_transfer_price_ars: string | null; net_transfer_price_ars_palermo: string | null;
      available_days: number[];
      product_available_days: number[];
      default_capacity_per_day: number;
      product_name: string; product_slug: string;
      is_active: boolean; product_active: boolean;
    }>(
      `SELECT
         o.id, o.product_id, o.name_es, o.name_en,
         o.price_adult_usd::text AS price_adult_usd,
         o.price_child_usd::text  AS price_child_usd,
         o.transfer_mode,
         o.transfer_price_usd::text AS transfer_price_usd,
         o.transfer_price_usd_palermo::text AS transfer_price_usd_palermo,
         o.net_price_adult_usd::text    AS net_price_adult_usd,
         o.net_price_child_usd::text    AS net_price_child_usd,
         o.net_transfer_price_usd::text AS net_transfer_price_usd,
         o.net_transfer_price_usd_palermo::text AS net_transfer_price_usd_palermo,
         o.net_price_currency,
         o.net_price_adult_ars::text    AS net_price_adult_ars,
         o.net_price_child_ars::text    AS net_price_child_ars,
         o.net_transfer_price_ars::text AS net_transfer_price_ars,
         o.net_transfer_price_ars_palermo::text AS net_transfer_price_ars_palermo,
         o.available_days, p.available_days AS product_available_days, o.default_capacity_per_day, o.is_active,
         p.name AS product_name, p.slug AS product_slug,
         p.is_active AS product_active
       FROM product_options o
       JOIN products p ON p.id = o.product_id
      WHERE o.id = $1 LIMIT 1`,
      [input.option_id],
    );
    const option = optionRows[0];
    if (!option || !option.is_active || !option.product_active) {
      return res.status(404).json({ error: 'Opción no encontrada o inactiva' });
    }

    // Validar día de operación
    const date = new Date(`${input.service_date}T00:00:00`);
    if (Number.isNaN(date.getTime())) return res.status(400).json({ error: 'Fecha inválida' });
    if (input.service_date < todayInBuenosAires()) return res.status(400).json({ error: 'La fecha no puede ser pasada' });
    // Días de la casa Y del tier (operatingDayLogic.ts).
    if (!isOperatingDay(input.service_date, option.available_days, option.product_available_days)) {
      return res.status(400).json({ error: 'La opción no opera ese día', available_days: option.available_days });
    }
    // Horizonte + horario límite: el recomendador los ve en su configuración como reglas que lo
    // alcanzan, pero antes el servidor no se los aplicaba (bookingWindowLogic.ts).
    const windowErr = await bookingWindowError(input.service_date, { cutoff: true });
    if (windowErr) return res.status(windowErr.status).json({ error: windowErr.message });

    // Validar disponibilidad puntual: fechas cerradas y capacidad real
    const availCheck = await checkSingleDateAvailability(
      option.id, option.default_capacity_per_day, input.service_date, input.adults + input.children,
    );
    if (!availCheck.ok) {
      return res.status(409).json({ error: availCheck.message ?? 'Fecha no disponible' });
    }

    // Calcular totales
    // Totales, traslado por zona, infantes y neto: reglas en bookingTotalsLogic.ts (con tests).
    const rate = await getExchangeRate();
    const totals = computeBookingTotals(option, input, rate);
    if (!totals.ok) return res.status(400).json({ error: 'Esta opción no tiene precio para menores' });
    const { priceAdult, priceChild, subtotalUsd } = totals;
    const transferQty = totals.transferQty;
    if (missingTransferHotel(transferQty, input.transfer_hotel)) return res.status(400).json({ error: TRANSFER_HOTEL_MESSAGE });
    const infants = totals.infants;
    const infantTransferUsd = totals.infantTransferUsd;
    const netTotalUsd = totals.netTotalUsd;
    const totalArs = convertUsdToArs(subtotalUsd, rate);
    // Sin el markup del admin: solo para convertir la comisión del recomendador.
    const commissionRate = await getBaseExchangeRate();

    // Crear orden — ref_code = código del vendedor, utm marca origen
    const order = await createPendingOrder({
      customer: input.customer,
      item: {
        product_id: option.product_id,
        option_id: option.id,
        product_name_snapshot: option.product_name,
        option_name_snapshot: option.name_es,
        service_date: input.service_date,
        adults: input.adults,
        children: input.children,
        unit_price_adult_usd: priceAdult,
        unit_price_child_usd: option.price_child_usd != null ? priceChild : null,
        subtotal_usd: subtotalUsd,
        transfer_qty: transferQty,
        transfer_hotel: input.transfer_hotel ?? null,
        transfer_room: (transferQty > 0 && input.transfer_room) ? input.transfer_room : null,
        infants,
        infant_transfer_usd: infantTransferUsd,
        net_total_usd: netTotalUsd,
        net_units: totals.netUnits,
      },
      total_usd: subtotalUsd,
      total_ars: totalArs,
      exchange_rate_used: rate,
      commission_exchange_rate_used: commissionRate,
      ref_code: seller.code,
      payment_method: input.payment_method,
      default_capacity_per_day: option.default_capacity_per_day,
      utm: { source: 'seller_portal', medium: seller.code, campaign: null },
      seller_member_id: sellerMemberId,
    });

    // ── Pago en efectivo ──────────────────────────────────
    if (input.payment_method === 'cash') {
      await logPaymentEvent(order.id, 'cash_order_created_by_seller', null, {
        seller_code: seller.code, seller_member_id: sellerMemberId, seller_member_name: sellerMemberName,
      });
      sendCashOrderNotifications(order.id).catch((err) =>
        console.error('[email] sendCashOrderNotifications failed for seller order', order.id, err),
      );
      return res.status(201).json({
        data: { order_public_id: order.public_id, order_number: order.order_number, payment_method: 'cash', total_usd: subtotalUsd },
      });
    }

    // ── PIX (Nautt) ───────────────────────────────────────
    // Igual que MP: el pasajero recibe por email el link de pago (a la página con el QR).
    if (input.payment_method === 'pix') {
      try {
        const charge = await createPixCharge({
          amountUsd: subtotalUsd,
          orderRef: order.public_id,
          description: `${option.name_es} — ${option.product_name}`,
        });
        await setOrderPixCharge(order.id, charge);
        await logPaymentEvent(order.id, 'pix_charge_created_by_seller', charge.nauttOrderUuid, {
          seller_code: seller.code, fiat_brl: charge.fiatAmountBrl,
        });
        const pixUrl = `${config.WEB_ORIGIN}/checkout/pix?order=${order.public_id}`;
        sendPaymentLinkEmail(order.id, pixUrl).catch((err) =>
          console.error('[email] sendPaymentLinkEmail (PIX) failed for seller order', order.id, err),
        );
        return res.json({
          data: { order_public_id: order.public_id, order_number: order.order_number, payment_method: 'pix', total_usd: subtotalUsd, total_ars: totalArs },
        });
      } catch (err) {
        await failOrderWithoutCharge(order.id, (err as Error).message).catch(() => {});
        return res.status(502).json({ error: 'No se pudo generar el cobro con PIX. Probá con otro medio de pago.' });
      }
    }

    // ── Mercado Pago ──────────────────────────────────────
    let link: Awaited<ReturnType<typeof createOrderCardLink>>;
    try {
      link = await createOrderCardLink(order.id, {
        orderPublicId: order.public_id,
        title: `${option.name_es} — ${option.product_name}`,
        totalArs,
        quantityAdults: input.adults,
        quantityChildren: input.children,
        customer: {
          name: input.customer.name,
          email: input.customer.email,
          phone: input.customer.phone ?? undefined,
        },
        metadata: {
          order_id: String(order.id),
          seller_ref: seller.code,
          option_id: option.id,
          product_slug: option.product_slug,
          service_date: input.service_date,
        },
        webOrigin: config.WEB_ORIGIN,
        // El link vence junto con la reserva (expireOrders.ts): antes no vencía y se podía
        // pagar una reserva ya caducada.
        expiresInMinutes: ORDER_LINK_EXPIRY_HOURS * 60,
      });
    } catch (err) {
      await failOrderWithoutCharge(order.id, (err as Error).message).catch(() => {});
      return res.status(502).json({ error: 'No se pudo generar el link de pago con tarjeta. Probá de nuevo en un momento.' });
    }
    await logPaymentEvent(order.id, 'preference_created_by_seller', link.reference, { init_point: link.url, provider: link.provider });

    // El vendedor no ve ni reenvía el link de MP — se lo mandamos al cliente por email.
    sendPaymentLinkEmail(order.id, link.url).catch((err) =>
      console.error('[email] sendPaymentLinkEmail failed for seller order', order.id, err),
    );

    res.json({
      data: {
        order_public_id: order.public_id, order_number: order.order_number,
        payment_method: 'mercadopago',
        total_usd: subtotalUsd,
        total_ars: totalArs,
      },
    });
  } catch (err) { next(err); }
});

// GET /api/seller/me/qr — QR PNG del link de referido del vendedor autenticado
sellerRouter.get('/me/qr', async (req, res, next) => {
  try {
    const { rows } = await pool.query<{ code: string; alias: string }>(
      `SELECT code, alias FROM sellers WHERE id = $1 LIMIT 1`,
      [req.seller!.sellerId],
    );
    const seller = rows[0];
    if (!seller) return res.status(404).json({ error: 'Not found' });

    // El QR se imprime: apunta al CÓDIGO (permanente), no al alias (editable). Ver sellerQrLogic.ts.
    const target = sellerQrUrl(config.WEB_ORIGIN, seller.code);
    const size = Math.min(1024, Math.max(128, Number(req.query.size ?? 512)));
    const buf = await QRCode.toBuffer(target, {
      errorCorrectionLevel: 'M',
      margin: 2,
      width: size,
      color: { dark: '#0d0a0a', light: '#ffffff' },
    });
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Content-Disposition', `inline; filename="qr-${seller.alias}.png"`);
    res.send(buf);
  } catch (err) { next(err); }
});

// GET /api/seller/me/commissions/:date/orders — órdenes incluidas en una liquidación
sellerRouter.get('/me/commissions/:date/orders', async (req, res, next) => {
  try {
    const dateParam = req.params.date;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateParam)) {
      return res.status(400).json({ error: 'Fecha inválida. Formato esperado: YYYY-MM-DD' });
    }
    const { rows } = await pool.query(
      `SELECT
         o.public_id, o.order_number,
         oi.product_name_snapshot  AS product_name,
         oi.option_name_snapshot   AS option_name,
         to_char(oi.service_date, 'YYYY-MM-DD') AS service_date,
         oi.adults, oi.children, oi.infants,
         o.customer_name, o.customer_email, o.customer_phone, o.customer_nationality,
         o.total_usd::float        AS total_usd,
         o.total_ars::float        AS total_ars,
         o.payment_method,
         o.status::text            AS status,
         a.commission_amount_usd::float AS commission_amount_usd,
         a.commission_amount_ars::float AS commission_amount_ars,
         o.created_at
       FROM order_attributions a
       JOIN orders o       ON o.id = a.order_id
       JOIN order_items oi ON oi.order_id = o.id
      WHERE a.seller_id = $1
        AND DATE(a.paid_to_seller_at AT TIME ZONE 'America/Argentina/Buenos_Aires') = $2::date
      ORDER BY o.created_at DESC`,
      [req.seller!.sellerId, dateParam],
    );
    res.json({ data: rows });
  } catch (err) { next(err); }
});

const collectCashSchema = z.object({
  currency: z.enum(['ARS', 'USD']).default('ARS'),
  // Sub-vendedor (ej. conserje) que cobró — opcional, se puede marcar acá si no se
  // marcó al cargar la reserva (o para corregirlo).
  seller_member_id: z.number().int().positive().optional(),
  seller_member_pin: z.string().regex(/^\d{4,6}$/).optional(),
  // Reserva con una ampliación en efectivo todavía sin cobrar: se cobra todo junto, con un solo botón (19/12).
  // Sin esto, el portal mostraba dos botones y el de la ampliación fallaba hasta cobrar la reserva original.
  collect_addons: z.boolean().optional(),
});

// POST /api/seller/me/orders/:publicId/collect — vendedor confirma que recibió el dinero en efectivo
sellerRouter.post('/me/orders/:publicId/collect', async (req, res, next) => {
  try {
    const publicId = req.params.publicId;
    if (!publicId) return res.status(400).json({ error: 'publicId requerido' });
    const parsedCurrency = collectCashSchema.safeParse(req.body ?? {});
    if (!parsedCurrency.success) return res.status(400).json({ error: 'Moneda inválida' });
    const { currency, seller_member_id, seller_member_pin, collect_addons } = parsedCurrency.data;

    // Si el vendedor tiene equipo cargado, confirmar el cobro exige identificarse con PIN.
    const memberCheck = await requireMemberIfTeamExists(req.seller!.sellerId, { seller_member_id, seller_member_pin });
    if (!memberCheck.ok) return res.status(memberCheck.httpStatus).json({ error: memberCheck.error });
    const sellerMemberId = memberCheck.memberId;

    // Verificar que la orden pertenece a este vendedor, es cash y está pendiente
    const { rows } = await pool.query<{
      id: number;
      status: string;
      payment_method: string;
    }>(
      `SELECT o.id, o.status, o.payment_method
         FROM orders o
         JOIN order_attributions a ON a.order_id = o.id
        WHERE o.public_id = $1
          AND a.seller_id = $2
        LIMIT 1`,
      [publicId, req.seller!.sellerId],
    );
    const order = rows[0];

    if (!order) return res.status(404).json({ error: 'Orden no encontrada' });
    if (order.payment_method !== 'cash') {
      return res.status(400).json({ error: 'Esta orden no es de tipo efectivo' });
    }
    if (order.status !== 'pending') {
      return res.status(409).json({ error: 'La orden ya fue procesada anteriormente' });
    }

    // Marcar como pagada de forma atómica: el WHERE status = 'pending' evita que un
    // doble clic (o el admin confirmando el mismo cobro en paralelo) dispare el email
    // de confirmación dos veces — solo una de las dos requests gana la carrera.
    const { rowCount } = await pool.query(
      `UPDATE orders
          SET status = 'paid',
              paid_at = NOW(),
              cash_collected_at = NOW(),
              cash_collected_currency = $2
        WHERE id = $1 AND status = 'pending'`,
      [order.id, currency],
    );
    if (!rowCount) {
      return res.status(409).json({ error: 'La orden ya fue procesada anteriormente' });
    }

    if (sellerMemberId != null) {
      await pool.query(
        `UPDATE order_attributions SET seller_member_id = $2 WHERE order_id = $1`,
        [order.id, sellerMemberId],
      );
    }

    await logPaymentEvent(order.id, 'cash_collected_by_seller', null, {
      seller_id: req.seller!.sellerId, currency, seller_member_id: memberCheck.memberId, seller_member_name: memberCheck.memberName,
    });

    // Cobro conjunto: con la reserva ya cobrada, las ampliaciones en efectivo pendientes se cobran en el mismo
    // paso (cada una con su propio evento en el histórico). Si alguna no se puede aplicar, la reserva igual queda
    // cobrada y se avisa, así la ampliación se resuelve con su propio botón.
    let addonsCollected = 0;
    let addonWarning: string | null = null;
    if (collect_addons) {
      const { rows: pendingAddons } = await pool.query<{ public_id: string }>(
        `SELECT public_id FROM order_addons WHERE order_id = $1 AND status = 'pending' AND payment_method = 'cash' ORDER BY id`,
        [order.id],
      );
      for (const ad of pendingAddons) {
        try {
          const r = await applyAddonPayment(
            ad.public_id, null,
            memberCheck.memberId != null ? { id: memberCheck.memberId, name: memberCheck.memberName ?? '' } : null,
          );
          if (r.applied && !r.closedOrder) addonsCollected += 1;
          else addonWarning = r.needsReview ?? 'No se pudo cobrar la ampliación.';
        } catch (e) {
          console.error('[collect] cobro conjunto de la ampliación falló', e);
          addonWarning = 'No se pudo cobrar la ampliación.';
        }
      }
    }

    // Aviso en vivo al panel de órdenes del admin — el vendedor confirmó el cobro,
    // no el admin, así que le sirve enterarse sin recargar.
    notifyAdminsNewOrderPaid(order.id).catch((e) =>
      console.error('[notif] notifyAdminsNewOrderPaid failed:', e),
    );

    // Enviar emails a todas las partes (cliente + admin + vendedor). Un solo juego de mails, después de sumar la
    // ampliación: el comprobante ya muestra la reserva completa.
    sendCashCollectedNotifications(order.id).catch((e) =>
      console.error('[collect] email send failed:', e),
    );

    res.json({ data: { ok: true, addons_collected: addonsCollected, addon_warning: addonWarning } });
  } catch (err) { next(err); }
});

const verifyMemberPinSchema = z.object({
  seller_member_id: z.number().int().positive(),
  seller_member_pin: z.string().regex(/^\d{4,6}$/),
});

// POST /api/seller/me/verify-member-pin — valida el PIN de un sub-vendedor sin
// hacer ninguna acción de negocio. Sirve para que el portal pida el PIN una sola
// vez por orden y reuse el resultado en las acciones siguientes (cobrar,
// modificar, cancelar, asignar), en vez de volver a pedirlo en cada una.
sellerRouter.post('/me/verify-member-pin', async (req, res, next) => {
  try {
    const parsed = verifyMemberPinSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Datos inválidos', details: parsed.error.flatten() });
    const resolved = await resolveSellerMember(req.seller!.sellerId, parsed.data.seller_member_id, parsed.data.seller_member_pin);
    if (!resolved.ok) return res.status(resolved.httpStatus).json({ error: resolved.error });
    res.json({ data: { ok: true, member_id: resolved.memberId } });
  } catch (err) { next(err); }
});

const verifyAdminPinSchema = z.object({
  admin_pin: z.string().regex(/^\d{4,6}$/),
});

// POST /api/seller/me/verify-admin-pin — mismo propósito que verify-member-pin
// pero para el PIN de administrador: lo valida sin ejecutar ninguna acción, así el
// gate de arriba de la orden (OrderMemberGate) puede ofrecer "soy administrador"
// como alternativa a identificarse como un sub-vendedor.
sellerRouter.post('/me/verify-admin-pin', async (req, res, next) => {
  try {
    const parsed = verifyAdminPinSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Datos inválidos', details: parsed.error.flatten() });
    const check = await requireAdminPin(req.seller!.sellerId, parsed.data.admin_pin);
    if (!check.ok) return res.status(check.httpStatus).json({ error: check.error });
    res.json({ data: { ok: true } });
  } catch (err) { next(err); }
});

const attributionSchema = z.object({
  seller_member_id: z.number().int().positive().nullable(),
  admin_pin: z.string().regex(/^\d{4,6}$/).optional(),
});

// PATCH /api/seller/me/orders/:publicId/attribution — marca (o corrige) qué persona de
// mi equipo cerró esta venta. Sirve para las que no tuvieron touchpoint humano al
// crearse (ej. el pasajero pagó por Mercado Pago solo desde la habitación) y el hotel
// se entera después de quién la asistió. Mandar seller_member_id: null la limpia.
//
// A diferencia del auto-reclamo ("¿es tuya?", ver requestOrderAttribution — cualquier
// sub-vendedor puede pedirlo con su propio PIN, pero queda pendiente hasta que el
// administrador lo apruebe), ESTA reasignación es directa e inmediata: por eso solo la
// autoriza el PIN de ADMINISTRADOR del vendedor, nunca el PIN de un sub-vendedor —
// ni siquiera para auto-identificarse en una venta en efectivo.
sellerRouter.patch('/me/orders/:publicId/attribution', async (req, res, next) => {
  try {
    const publicId = req.params.publicId;
    const parsed = attributionSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Datos inválidos', details: parsed.error.flatten() });
    const { seller_member_id, admin_pin } = parsed.data;

    const { rows } = await pool.query<{ id: number; payment_method: string }>(
      `SELECT o.id, o.payment_method
         FROM orders o
         JOIN order_attributions a ON a.order_id = o.id
        WHERE o.public_id = $1 AND a.seller_id = $2
        LIMIT 1`,
      [publicId, req.seller!.sellerId],
    );
    const order = rows[0];
    if (!order) return res.status(404).json({ error: 'Orden no encontrada' });

    let sellerMemberId: number | null = null;
    let sellerMemberName: string | null = null;
    let assignedByAdmin = false;
    let assignedOpen = false;
    const { pinRequired } = await getTeamMode(req.seller!.sellerId);
    if (!pinRequired) {
      // Modo abierto: cualquiera del equipo puede marcar (o corregir) directamente,
      // sin PIN de ningún tipo — ni propio ni de administrador.
      assignedOpen = true;
      if (seller_member_id != null) {
        const member = await findActiveSellerMember(req.seller!.sellerId, seller_member_id);
        if (!member) return res.status(404).json({ error: 'No encontramos a esa persona en tu equipo.' });
        sellerMemberId = member.id;
        sellerMemberName = member.name;
      }
    } else {
      const adminCheck = await requireAdminPin(req.seller!.sellerId, admin_pin);
      if (!adminCheck.ok) return res.status(adminCheck.httpStatus).json({ error: adminCheck.error });
      assignedByAdmin = true;
      if (seller_member_id != null) {
        const member = await findActiveSellerMember(req.seller!.sellerId, seller_member_id);
        if (!member) return res.status(404).json({ error: 'No encontramos a esa persona en tu equipo.' });
        sellerMemberId = member.id;
        sellerMemberName = member.name;
      }
    }

    await pool.query(
      `UPDATE order_attributions SET seller_member_id = $2 WHERE order_id = $1`,
      [order.id, sellerMemberId],
    );
    await clearPendingAttributionRequests(order.id);
    if (assignedOpen) {
      await logPaymentEvent(order.id, 'attribution_set_open', null, {
        seller_member_id: sellerMemberId,
        seller_member_name: sellerMemberName,
      });
    } else if (assignedByAdmin) {
      await logPaymentEvent(order.id, 'attribution_set_by_admin', null, {
        seller_member_id: sellerMemberId,
        seller_member_name: sellerMemberName,
      });
    }
    res.json({ data: { ok: true } });
  } catch (err) { next(err); }
});

const attributionRequestSchema = z.object({
  seller_member_id: z.number().int().positive(),
  seller_member_pin: z.string().regex(/^\d{4,6}$/),
});

// POST /api/seller/me/orders/:publicId/attribution-request — un sub-vendedor pide que
// se le sume una venta sin touchpoint (MP/Pix desde la habitación) con SU PROPIO PIN.
// No la asigna: queda pendiente hasta que el administrador la apruebe o la rechace en
// /me/attribution-requests/:id. Así el conserje puede reclamarla al toque, sin
// depender de que el administrador esté disponible en el momento, pero nadie puede
// autoatribuirse una venta ajena sin que alguien más lo valide.
sellerRouter.post('/me/orders/:publicId/attribution-request', async (req, res, next) => {
  try {
    const parsed = attributionRequestSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Datos inválidos', details: parsed.error.flatten() });
    const result = await requestOrderAttribution(
      req.seller!.sellerId,
      req.params.publicId,
      parsed.data.seller_member_id,
      parsed.data.seller_member_pin,
    );
    if (!result.ok) return res.status(result.httpStatus).json({ error: result.error });
    res.json({ data: { ok: true, request_id: result.requestId } });
  } catch (err) { next(err); }
});

// GET /api/seller/me/attribution-requests — reclamos pendientes de aprobar, para que
// el administrador del vendedor vea de un vistazo lo que tiene para revisar.
sellerRouter.get('/me/attribution-requests', async (req, res, next) => {
  try {
    const requests = await listPendingAttributionRequests(req.seller!.sellerId);
    res.json({ data: requests });
  } catch (err) { next(err); }
});

const resolveAttributionRequestSchema = z.object({
  decision: z.enum(['approve', 'reject']),
  admin_pin: z.string().regex(/^\d{4,6}$/),
});

// PATCH /api/seller/me/attribution-requests/:id — el administrador del vendedor
// aprueba o rechaza un reclamo, con su propio PIN. Aprobar es lo único que efectivamente
// escribe en order_attributions.
sellerRouter.patch('/me/attribution-requests/:id', async (req, res, next) => {
  try {
    const requestId = Number(req.params.id);
    if (!Number.isInteger(requestId)) return res.status(400).json({ error: 'ID inválido' });
    const parsed = resolveAttributionRequestSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Datos inválidos', details: parsed.error.flatten() });
    const result = await resolveAttributionRequest(
      req.seller!.sellerId, requestId, parsed.data.decision, parsed.data.admin_pin,
    );
    if (!result.ok) return res.status(result.httpStatus).json({ error: result.error });
    res.json({ data: { ok: true, approved: result.approved } });
  } catch (err) { next(err); }
});

// POST /api/seller/me/orders/:publicId/increase-cash — el vendedor suma pasajeros a una
// reserva EN EFECTIVO suya: crea una ampliación PENDIENTE de cobro (reserva el cupo).
// Después confirma el cobro (flujo pendiente → cobrada, como la reserva original).
const sellerIncreaseSchema = z.object({
  adults: z.number().int().min(1).max(20),
  children: z.number().int().min(0).max(20),
  infants: z.number().int().min(0).max(20).optional(),
  add_transfer: z.boolean().optional(),
  transfer_zone: z.enum(['centro', 'palermo']).optional(),
  transfer_hotel: z.string().max(200).optional(),
  transfer_room: z.string().max(80).optional(),
  seller_member_id: z.number().int().positive().optional(),
  seller_member_pin: z.string().regex(/^\d{4,6}$/).optional(),
  admin_pin: z.string().regex(/^\d{4,6}$/).optional(),
  notify_customer: z.boolean().optional().default(true),
  reason: z.string().max(500).nullish(),
  // Cambio de fecha pedido en la misma acción: se guarda todo junto o nada.
  new_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

sellerRouter.post('/me/orders/:publicId/increase-cash', async (req, res, next) => {
  try {
    const publicId = req.params.publicId;
    if (!/^[0-9a-f-]{8,40}$/i.test(publicId)) return res.status(400).json({ error: 'ID inválido' });
    const parsed = sellerIncreaseSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Datos inválidos', details: parsed.error.flatten() });

    const memberCheck = await resolveMemberOrAdmin(req.seller!.sellerId, parsed.data);
    if (!memberCheck.ok) return res.status(memberCheck.httpStatus).json({ error: memberCheck.error });

    const result = await createCashAddonForOrder({
      orderPublicId: publicId, adults: parsed.data.adults, children: parsed.data.children,
      infants: parsed.data.infants, addTransfer: parsed.data.add_transfer,
      transferZone: parsed.data.transfer_zone, transferHotel: parsed.data.transfer_hotel,
      transferRoom: parsed.data.transfer_room,
      restrictSellerId: req.seller!.sellerId,
      actor: memberCheck.byAdmin ? 'admin' : 'seller',
      actorMemberId: memberCheck.memberId, actorMemberName: memberCheck.memberName,
      newDate: parsed.data.new_date, notifyCustomer: parsed.data.notify_customer,
    });
    if (!result.ok) return res.status(result.httpStatus).json({ error: result.error });
    await logDateChange(result.orderId, result.dateChange, {
      actor: memberCheck.byAdmin ? 'admin' : 'seller', reason: parsed.data.reason ?? null,
      seller_member_id: memberCheck.memberId, seller_member_name: memberCheck.memberName,
    });
    const mail = { notifyCustomer: parsed.data.notify_customer, reason: parsed.data.reason, dateChange: result.dateChange, actor: 'seller' as const };

    if (result.appliedImmediately) {
      // Infantes solos y/o traslado incluido activado: ya se aplicó, sin costo.
      sendFreeOrderUpdateNotifications(result.orderId, result.transferActivated, mail).catch((e) =>
        console.error('[email] free order update notification failed for order', result.orderId, e));
      return res.json({ data: result.data });
    }

    sendCashAddonPendingNotifications(
      result.orderId, result.extraAdults, result.extraChildren, result.extraInfants,
      result.data.charge_ars, result.newTransferQty, mail,
    ).catch((e) => console.error('[email] cash addon pending notification failed for order', result.orderId, e));

    res.json({ data: result.data });
  } catch (err) { next(err); }
});

// POST /api/seller/me/orders/:publicId/transfer-hotel — corrige el hotel/habitación de un
// traslado ya activo de una orden suya. No toca precio ni pasajeros.
const sellerTransferHotelSchema = z.object({
  hotel: z.string().min(1).max(200),
  room: z.string().max(80).optional().nullable(),
  seller_member_id: z.number().int().positive().optional(),
  seller_member_pin: z.string().regex(/^\d{4,6}$/).optional(),
  admin_pin: z.string().regex(/^\d{4,6}$/).optional(),
});

sellerRouter.post('/me/orders/:publicId/transfer-hotel', async (req, res, next) => {
  try {
    const publicId = req.params.publicId;
    if (!/^[0-9a-f-]{8,40}$/i.test(publicId)) return res.status(400).json({ error: 'ID inválido' });
    const parsed = sellerTransferHotelSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Datos inválidos', details: parsed.error.flatten() });

    const memberCheck = await resolveMemberOrAdmin(req.seller!.sellerId, parsed.data);
    if (!memberCheck.ok) return res.status(memberCheck.httpStatus).json({ error: memberCheck.error });

    const result = await updateTransferHotel({
      orderPublicId: publicId, hotel: parsed.data.hotel, room: parsed.data.room,
      restrictSellerId: req.seller!.sellerId,
      actor: memberCheck.byAdmin ? 'admin' : 'seller',
      actorMemberId: memberCheck.memberId, actorMemberName: memberCheck.memberName,
    });
    if (!result.ok) return res.status(result.httpStatus).json({ error: result.error });
    res.json({ data: { ok: true, transfer_hotel: result.hotel, transfer_room: result.room } });
  } catch (err) { next(err); }
});

// GET /api/seller/me/orders/:publicId/addons — ampliaciones pendientes de una orden suya
sellerRouter.get('/me/orders/:publicId/addons', async (req, res, next) => {
  try {
    const publicId = req.params.publicId;
    if (!/^[0-9a-f-]{8,40}$/i.test(publicId)) return res.status(400).json({ error: 'ID inválido' });
    const addons = await listPendingAddonsByOrderPublicId(publicId, req.seller!.sellerId);
    // El vendedor no ve links de Mercado Pago de ampliaciones tampoco.
    const sanitized = addons.map(({ mp_init_point: _mp_init_point, ...rest }) => rest);
    res.json({ data: sanitized });
  } catch (err) { next(err); }
});

const sellerMemberOnlySchema = z.object({
  seller_member_id: z.number().int().positive().optional(),
  seller_member_pin: z.string().regex(/^\d{4,6}$/).optional(),
});

// POST /api/seller/me/addons/:addonPublicId/collect — confirma el cobro de una ampliación en efectivo
sellerRouter.post('/me/addons/:addonPublicId/collect', async (req, res, next) => {
  try {
    const addonPublicId = req.params.addonPublicId;
    if (!/^[0-9a-f-]{8,40}$/i.test(addonPublicId)) return res.status(400).json({ error: 'ID inválido' });
    const parsedMember = sellerMemberOnlySchema.safeParse(req.body ?? {});
    if (!parsedMember.success) return res.status(400).json({ error: 'Datos inválidos', details: parsedMember.error.flatten() });
    const memberCheck = await requireMemberIfTeamExists(req.seller!.sellerId, parsedMember.data);
    if (!memberCheck.ok) return res.status(memberCheck.httpStatus).json({ error: memberCheck.error });

    const addon = await getAddonForAction(addonPublicId);
    if (!addon || addon.seller_id !== req.seller!.sellerId) return res.status(404).json({ error: 'Ampliación no encontrada' });
    if (addon.payment_method !== 'cash') return res.status(400).json({ error: 'Esta ampliación no es en efectivo.' });
    if (addon.status !== 'pending') return res.status(409).json({ error: 'La ampliación ya fue procesada.' });

    const r = await applyAddonPayment(
      addonPublicId, null,
      memberCheck.memberId != null ? { id: memberCheck.memberId, name: memberCheck.memberName ?? '' } : null,
    );
    if (!r.applied) return res.status(409).json({ error: r.needsReview ?? 'No se pudo aplicar la ampliación.' });
    if (r.closedOrder) {
      return res.status(409).json({ error: 'La reserva ya se había cerrado (reintegrada/cancelada) antes de este cobro — no se sumó el pasajero extra. Queda registrado para revisión manual.' });
    }
    if (!r.alreadyApplied && r.orderId != null) {
      sendOrderIncreasedNotifications(r.orderId, r.chargeUsd ?? 0, r.chargeArs ?? 0, null, r.extraAdults != null ? {
        extraAdults: r.extraAdults, extraChildren: r.extraChildren ?? 0, extraInfants: r.extraInfants ?? 0,
        origTransferQty: r.origTransferQty ?? 0, newTransferQty: r.newTransferQty ?? 0,
      } : null).catch((e) =>
        console.error('[email] seller cash addon collect notification failed', e));
    }
    res.json({ data: { ok: true, charge_usd: r.chargeUsd, charge_ars: r.chargeArs } });
  } catch (err) { next(err); }
});

// POST /api/seller/me/addons/:addonPublicId/cancel — cancela una ampliación pendiente suya
sellerRouter.post('/me/addons/:addonPublicId/cancel', async (req, res, next) => {
  try {
    const addonPublicId = req.params.addonPublicId;
    if (!/^[0-9a-f-]{8,40}$/i.test(addonPublicId)) return res.status(400).json({ error: 'ID inválido' });
    const parsedMember = sellerMemberOnlySchema.safeParse(req.body ?? {});
    if (!parsedMember.success) return res.status(400).json({ error: 'Datos inválidos', details: parsedMember.error.flatten() });
    const memberCheck = await requireMemberIfTeamExists(req.seller!.sellerId, parsedMember.data);
    if (!memberCheck.ok) return res.status(memberCheck.httpStatus).json({ error: memberCheck.error });

    const addon = await getAddonForAction(addonPublicId);
    if (!addon || addon.seller_id !== req.seller!.sellerId) return res.status(404).json({ error: 'Ampliación no encontrada' });
    if (addon.service_date && showAlreadyPassed(addon.service_date)) return res.status(409).json({ error: SHOW_PASSED_MESSAGE });
    const orderId = await cancelAddon(addonPublicId);
    if (orderId == null) return res.status(409).json({ error: 'La ampliación no está pendiente.' });
    await logPaymentEvent(orderId, 'addon_cancelled', null, {
      addon_public_id: addonPublicId, seller_member_id: memberCheck.memberId, seller_member_name: memberCheck.memberName,
    });
    announceAddonClosed({ publicId: addonPublicId }, 'seller').catch((e) => console.error('[addons] aviso de anulación falló', e));
    res.json({ data: { ok: true } });
  } catch (err) { next(err); }
});

// POST /api/seller/me/orders/:publicId/reduce-cash — el vendedor reduce una reserva
// SUYA en efectivo ya cobrada y le devuelve el delta en mano al pasajero.
const sellerReduceSchema = z.object({
  adults: z.number().int().min(1).max(20),
  children: z.number().int().min(0).max(20),
  transfer_qty: z.number().int().min(0).max(40),
  infants: z.number().int().min(0).max(20),
  notify_customer: z.boolean().optional().default(true),
  reason: z.string().max(500).nullish(),
  // Presentes solo cuando la misma acción también reprogramó la fecha (ver
  // ModifyReservationModal): permiten mandar un único email combinado.
  reschedule_from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  reschedule_to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  // Cambio de fecha pedido en la misma acción: se guarda todo junto o nada.
  new_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  seller_member_id: z.number().int().positive().optional(),
  seller_member_pin: z.string().regex(/^\d{4,6}$/).optional(),
  admin_pin: z.string().regex(/^\d{4,6}$/).optional(),
});

sellerRouter.post('/me/orders/:publicId/reduce-cash', async (req, res, next) => {
  try {
    const publicId = req.params.publicId;
    if (!/^[0-9a-f-]{8,40}$/i.test(publicId)) return res.status(400).json({ error: 'ID inválido' });

    const parsed = sellerReduceSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Datos inválidos', details: parsed.error.flatten() });

    const memberCheck = await resolveMemberOrAdmin(req.seller!.sellerId, parsed.data);
    if (!memberCheck.ok) return res.status(memberCheck.httpStatus).json({ error: memberCheck.error });

    const { rows } = await pool.query<{
      order_id: number; status: string; payment_method: string;
      total_usd: number; total_ars: number; exchange_rate_used: number; commission_exchange_rate_used: number;
      item_id: number; adults: number; children: number;
      unit_price_adult_usd: number; unit_price_child_usd: number | null;
      subtotal_usd: number; transfer_qty: number; transfer_hotel: string | null;
      infants: number; infant_transfer_usd: number;
      net_adult: number | null; net_child: number | null; net_transfer: number | null;
      service_date: string | Date;
      net_total_usd: number | null; net_settled_at: string | null;
    }>(
      `SELECT o.id AS order_id, o.status::text AS status, o.payment_method,
              o.total_usd::float AS total_usd, o.total_ars::float AS total_ars, o.exchange_rate_used::float AS exchange_rate_used,
              COALESCE(o.commission_exchange_rate_used, o.exchange_rate_used)::float AS commission_exchange_rate_used,
              oi.id AS item_id, oi.adults, oi.children,
              oi.unit_price_adult_usd::float AS unit_price_adult_usd,
              oi.unit_price_child_usd::float AS unit_price_child_usd,
              oi.subtotal_usd::float AS subtotal_usd, oi.transfer_qty, oi.transfer_hotel,
              oi.infants, oi.infant_transfer_usd::float AS infant_transfer_usd,
              oi.net_adult_usd_snapshot::float AS net_adult, oi.net_child_usd_snapshot::float AS net_child,
              oi.net_transfer_usd_snapshot::float AS net_transfer,
              oi.service_date,
              a.net_total_usd_snapshot::float AS net_total_usd, a.net_settled_at
         FROM orders o
         JOIN order_attributions a ON a.order_id = o.id
         JOIN order_items oi ON oi.order_id = o.id
        WHERE o.public_id = $1 AND a.seller_id = $2
        ORDER BY oi.id
        LIMIT 1`,
      [publicId, req.seller!.sellerId],
    );
    const row = rows[0];
    if (!row) return res.status(404).json({ error: 'Reserva no encontrada' });
    if (row.payment_method !== 'cash') {
      return res.status(400).json({ error: 'Solo podés reducir reservas en efectivo. Las pagadas con tarjeta las reintegra el administrador.' });
    }
    if (row.status !== 'paid' && row.status !== 'pending') {
      return res.status(400).json({ error: `No se puede reducir una reserva en estado ${row.status}` });
    }
    if (row.net_settled_at) {
      return res.status(409).json({ error: 'Esta orden ya fue rendida al operador. No se puede modificar una vez liquidada.' });
    }
    if (showAlreadyPassed(row.service_date)) return res.status(409).json({ error: SHOW_PASSED_MESSAGE });
    const sellerReduceCheck = checkOperationWindow(await getModifyWindow(), row.service_date);
    if (sellerReduceCheck.blocked) return res.status(409).json({ error: sellerReduceCheck.message });
    await assertNoPendingAddon(row.order_id);

    const snap: OrderReductionSnapshot = {
      origAdults: row.adults,
      origChildren: row.children,
      unitPriceAdultUsd: row.unit_price_adult_usd,
      unitPriceChildUsd: row.unit_price_child_usd,
      subtotalUsd: row.subtotal_usd,
      transferQty: row.transfer_qty,
      origInfants: row.infants,
      infantTransferUsd: row.infant_transfer_usd,
      totalUsd: row.total_usd,
      totalArs: row.total_ars,
      exchangeRateUsed: row.exchange_rate_used,
      commissionExchangeRateUsed: row.commission_exchange_rate_used,
      commissionPercent: null,
    };
    const calc = computeOrderReduction(snap, {
      adults: parsed.data.adults,
      children: parsed.data.children,
      transferQty: parsed.data.transfer_qty,
      infants: parsed.data.infants,
    });
    if (!calc.ok) return res.status(400).json({ error: calc.error });

    const cash = recomputeCashCommission(row.net_total_usd, row.subtotal_usd, calc.newSubtotalUsd, {
      units: netUnitsFromRow(row.net_adult, row.net_child, row.net_transfer),
      before: { adults: row.adults, children: row.children, transferQty: row.transfer_qty, infants: row.infants },
      after: { adults: parsed.data.adults, children: parsed.data.children, transferQty: calc.newTransferQty, infants: calc.newInfants },
    });
    const newCommissionArs = Math.round(cash.newCommissionUsd * row.commission_exchange_rate_used * 100) / 100;

    const newTransferQty = calc.newTransferQty;
    // Sin cobrar todavía no hay devolución: la reducción solo achica lo que falta cobrar.
    const back = cashToReturn({
      status: row.status, totalUsd: row.total_usd, paidAddonsUsd: await paidAddonsUsd(row.order_id),
      reductionUsd: calc.refundUsd, reductionArs: calc.refundArs,
    });
    const noteLine = `[${new Date().toISOString()}] Reducción efectivo (vendedor): ${row.adults}→${parsed.data.adults} ad, ${row.children}→${parsed.data.children} men${newTransferQty !== row.transfer_qty ? `, traslado ${row.transfer_qty}→${newTransferQty}` : ''}. ${back.usd > 0 ? `Devolución en efectivo USD ${back.usd}` : 'Sin devolución'}${parsed.data.reason ? ` — ${parsed.data.reason}` : ''}`;
    // Fecha y pasajeros en la misma transacción: si algo no se puede, no cambia nada.
    const dateClient = await pool.connect();
    let plan: DatePlan | null = null;
    try {
      await dateClient.query('BEGIN');
      plan = await planReschedule(dateClient, {
        orderId: row.order_id, newDate: parsed.data.new_date, paxAfter: parsed.data.adults + parsed.data.children, cutoff: true,
      });
      await applyOrderReduction({
        orderId: row.order_id,
        itemId: row.item_id,
        origAdults: row.adults,
        origChildren: row.children,
        origInfants: row.infants,
        newAdults: parsed.data.adults,
        newChildren: parsed.data.children,
        newTransferQty,
        newInfants: calc.newInfants,
        newInfantTransferUsd: calc.newInfantTransferUsd,
        newTransferHotel: newTransferQty > 0 ? row.transfer_hotel : null,
        newSubtotalUsd: calc.newSubtotalUsd,
        newTotalUsd: calc.newTotalUsd,
        newTotalArs: calc.newTotalArs,
        refundUsd: back.usd,
        refundArs: back.ars,
        newCommissionUsd: cash.newCommissionUsd,
        newCommissionArs,
        newNetTotalUsd: cash.newNetTotalUsd,
        noteLine,
        actor: memberCheck.byAdmin ? 'admin' : 'seller',
        actorMemberId: memberCheck.memberId,
        actorMemberName: memberCheck.memberName,
      }, dateClient);
      if (plan) await moveOrderDate(dateClient, plan);
      await dateClient.query('COMMIT');
    } catch (err) {
      await dateClient.query('ROLLBACK');
      throw err;
    } finally {
      dateClient.release();
    }
    if (plan) {
      await logPaymentEvent(row.order_id, 'order_rescheduled', null, {
        prev_date: plan.prevDate, new_date: plan.newDate, reason: parsed.data.reason ?? null, actor: memberCheck.byAdmin ? 'admin' : 'seller', seller_member_id: memberCheck.memberId, seller_member_name: memberCheck.memberName,
      });
    }

    // Sin "notificar al cliente" el admin y el recomendador igual reciben su mail.
    {
      const dateChange = plan ? { prevDate: plan.prevDate, newDate: plan.newDate } : parsed.data.reschedule_from && parsed.data.reschedule_to
        ? { prevDate: parsed.data.reschedule_from, newDate: parsed.data.reschedule_to }
        : null;
      sendOrderModifiedNotifications(row.order_id, back.usd, back.ars, parsed.data.reason ?? null, true, dateChange, {
        origAdults: row.adults, newAdults: parsed.data.adults,
        origChildren: row.children, newChildren: parsed.data.children,
        origInfants: row.infants, newInfants: calc.newInfants,
        origTransferQty: row.transfer_qty, newTransferQty,
      }, { notifyCustomer: parsed.data.notify_customer !== false }).catch((e) =>
        console.error('[email] seller cash reduce notification failed for order', row.order_id, e),
      );
    }

    res.json({ data: { ok: true, refund_usd: back.usd, refund_ars: back.ars, new_total_usd: calc.newTotalUsd } });
  } catch (err) {
    if (err instanceof ConcurrentModificationError) return res.status(409).json({ error: err.message });
    next(err);
  }
});

// POST /api/seller/me/orders/:publicId/add-mp — deshabilitado: el vendedor no opera
// sobre órdenes de Mercado Pago. El admin gestiona los links de diferencia.
sellerRouter.post('/me/orders/:publicId/add-mp', async (_req, res) => {
  res.status(403).json({
    error: 'Las reservas pagadas con tarjeta las gestiona el administrador. Si el cliente necesita sumar pasajeros, coordinalo con nosotros.',
  });
});

// GET /api/seller/me/orders/:publicId/events — histórico de pasos de una orden suya
sellerRouter.get('/me/orders/:publicId/events', async (req, res, next) => {
  try {
    const publicId = req.params.publicId;
    if (!/^[0-9a-f-]{8,40}$/i.test(publicId)) return res.status(400).json({ error: 'ID inválido' });
    const { rows } = await pool.query(
      `SELECT pe.id, pe.event_type, pe.payload, pe.created_at, o.id AS order_id
         FROM payment_events pe
         JOIN orders o ON o.id = pe.order_id
         JOIN order_attributions a ON a.order_id = o.id
        WHERE o.public_id = $1 AND a.seller_id = $2
          AND pe.event_type NOT LIKE 'email\_%'   -- el registro de mails es del admin
        ORDER BY pe.created_at DESC
        LIMIT 50`,
      [publicId, req.seller!.sellerId],
    );
    // Con el desglose de cada ampliación o reducción (qué se cobró por adulto, infante y traslado).
    const data = rows.length > 0 ? await attachBreakdowns(rows[0].order_id, rows) : rows;
    res.json({ data: data.map(({ order_id: _o, ...r }) => r) });
  } catch (err) { next(err); }
});

// POST /api/seller/me/orders/:publicId/cancel — el vendedor cancela una reserva
// SUYA pagada en efectivo, siempre que no esté liquidada ni dentro de la ventana de cancelación.
// Las órdenes de Mercado Pago las cancela el administrador (ver payment_method check abajo).
const sellerCancelSchema = z.object({
  reason: z.string().max(500).nullish(),
  seller_member_id: z.number().int().positive().optional(),
  seller_member_pin: z.string().regex(/^\d{4,6}$/).optional(),
  admin_pin: z.string().regex(/^\d{4,6}$/).optional(),
});

sellerRouter.post('/me/orders/:publicId/cancel', async (req, res, next) => {
  try {
    const publicId = req.params.publicId;
    if (!/^[0-9a-f-]{8,40}$/i.test(publicId)) return res.status(400).json({ error: 'ID inválido' });

    const parsed = sellerCancelSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid input', details: parsed.error.flatten() });
    const reason = parsed.data.reason ?? null;

    const memberCheck = await resolveMemberOrAdmin(req.seller!.sellerId, parsed.data);
    if (!memberCheck.ok) return res.status(memberCheck.httpStatus).json({ error: memberCheck.error });

    const { rows } = await pool.query<{
      order_id: number; status: string; payment_method: string;
      net_settled_at: string | null; service_date: string;
    }>(
      `SELECT o.id AS order_id, o.status::text AS status, o.payment_method,
              a.net_settled_at, oi.service_date
         FROM orders o
         JOIN order_attributions a ON a.order_id = o.id
         JOIN order_items oi ON oi.order_id = o.id
        WHERE o.public_id = $1 AND a.seller_id = $2
        ORDER BY oi.id LIMIT 1`,
      [publicId, req.seller!.sellerId],
    );
    const row = rows[0];
    if (!row) return res.status(404).json({ error: 'Reserva no encontrada' });
    if (row.payment_method !== 'cash') {
      return res.status(403).json({ error: 'Las reservas online (tarjeta o PIX) las cancela el administrador — implican un reintegro al cliente. Pedile que se contacte con nosotros.' });
    }
    if (!['pending', 'paid'].includes(row.status)) {
      return res.status(400).json({ error: `No se puede cancelar una reserva en estado "${row.status}".` });
    }
    if (row.net_settled_at) {
      return res.status(409).json({ error: 'Esta orden ya fue rendida al operador. No se puede cancelar una vez liquidada.' });
    }
    if (showAlreadyPassed(row.service_date)) return res.status(409).json({ error: SHOW_PASSED_MESSAGE });
    const cancelCheck = checkOperationWindow(await getCancelWindow(), row.service_date);
    if (cancelCheck.blocked) return res.status(409).json({ error: cancelCheck.message });

    // WHERE status IN (...) hace la transición atómica: evita que un doble clic dispare
    // el email de cancelación (y su aviso de "coordiná la devolución") dos veces.
    const { rowCount } = await pool.query(
      `UPDATE orders
          SET status = 'cancelled',
              cancelled_by = 'seller',
              cancel_reason = $2,
              cancelled_at = NOW(),
              updated_at = NOW()
        WHERE id = $1 AND status IN ('pending', 'paid')`,
      [row.order_id, reason],
    );
    if (!rowCount) {
      return res.status(409).json({ error: 'La reserva ya fue procesada anteriormente' });
    }
    await logPaymentEvent(row.order_id, 'order_cancelled', null, {
      actor: memberCheck.byAdmin ? 'admin' : 'seller', seller_id: req.seller!.sellerId,
      seller_member_id: memberCheck.memberId, seller_member_name: memberCheck.memberName, reason,
    });

    // Notificar al cliente y al admin — el cliente debe coordinar devolución con el vendedor
    sendSellerCancelledNotifications(row.order_id, reason).catch((err) =>
      console.error('[email] seller cancel notifications failed:', err),
    );
    // La reserva completa se canceló: cualquier ampliación sin cobrar queda sin efecto.
    cancelPendingAddonsForOrder(row.order_id).catch((err) =>
      console.error('[addons] cancelPendingAddonsForOrder failed for order', row.order_id, err),
    );

    res.json({ data: { ok: true } });
  } catch (err) { next(err); }
});

// POST /api/seller/me/orders/:publicId/reschedule — reprograma la fecha de servicio.
const sellerRescheduleSchema = z.object({
  new_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  reason: z.string().max(500).nullish(),
  notify_customer: z.boolean().optional(),
  seller_member_id: z.number().int().positive().optional(),
  seller_member_pin: z.string().regex(/^\d{4,6}$/).optional(),
  admin_pin: z.string().regex(/^\d{4,6}$/).optional(),
});

sellerRouter.post('/me/orders/:publicId/reschedule', async (req, res, next) => {
  const publicId = req.params.publicId;
  if (!/^[0-9a-f-]{8,40}$/i.test(publicId)) return res.status(400).json({ error: 'ID inválido' });
  const parsed = sellerRescheduleSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Datos inválidos', details: parsed.error.flatten() });

  const memberCheck = await resolveMemberOrAdmin(req.seller!.sellerId, parsed.data);
  if (!memberCheck.ok) return res.status(memberCheck.httpStatus).json({ error: memberCheck.error });

  const { new_date, reason, notify_customer } = parsed.data;
  const newDateObj = new Date(`${new_date}T00:00:00`);
  if (Number.isNaN(newDateObj.getTime())) return res.status(400).json({ error: 'Fecha inválida' });
  if (new_date < todayInBuenosAires()) return res.status(400).json({ error: 'La fecha no puede ser pasada' });

  // Se resuelve ANTES de abrir la transacción: es una config global que no depende de la
  // orden, y no tiene sentido retener el lock de la fila mientras se espera esta consulta.
  const modifyWindowHours = await getModifyWindow();

  // Transaccional con advisory lock (mismo criterio que el reschedule del admin): evita
  // que dos reprogramaciones/reservas concurrentes a la misma fecha destino sobrevendan.
  // No se toma FOR UPDATE de la orden acá a propósito: applyOrderIncrease/createOrderAddon
  // toman el advisory lock ANTES que cualquier lock de fila, así que tomarlo al revés acá
  // invertía el orden entre rutas (riesgo de deadlock). El UPDATE final es optimista
  // (guarda `AND service_date = $3`) — si la orden cambió entre la lectura y la escritura,
  // no pisa nada, tira ConcurrentModificationError (409).
  const client: PoolClient = await pool.connect();
  try {
    await client.query('BEGIN');

    const { rows } = await client.query<{
      order_id: number; status: string; item_id: number; option_id: number;
      adults: number; children: number; service_date: string; net_settled_at: string | null;
      payment_method: string;
    }>(
      `SELECT o.id AS order_id, o.status::text AS status, o.payment_method,
              oi.id AS item_id, oi.option_id, oi.adults, oi.children,
              to_char(oi.service_date, 'YYYY-MM-DD') AS service_date,
              a.net_settled_at
         FROM orders o
         JOIN order_attributions a ON a.order_id = o.id
         JOIN order_items oi ON oi.order_id = o.id
        WHERE o.public_id = $1 AND a.seller_id = $2
        ORDER BY oi.id LIMIT 1`,
      [publicId, req.seller!.sellerId],
    );
    const row = rows[0];
    if (!row) throw new RouteValidationError(404, 'Reserva no encontrada');
    if (row.payment_method !== 'cash') {
      throw new RouteValidationError(403, 'Las reservas online (tarjeta o PIX) las reprograma el administrador. Pedile al cliente que se contacte con nosotros.');
    }
    if (!['pending', 'paid'].includes(row.status)) {
      throw new RouteValidationError(400, `No se puede reprogramar una reserva en estado "${row.status}".`);
    }
    if (row.net_settled_at) {
      throw new RouteValidationError(409, 'Esta orden ya fue rendida al operador. No se puede modificar una vez liquidada.');
    }
    if (row.service_date === new_date) {
      throw new RouteValidationError(400, 'La nueva fecha es igual a la fecha actual.');
    }

    if (showAlreadyPassed(row.service_date)) throw new RouteValidationError(409, SHOW_PASSED_MESSAGE);
    const windowCheck = checkOperationWindow(modifyWindowHours, row.service_date);
    if (windowCheck.blocked) throw new RouteValidationError(409, windowCheck.message ?? 'Fuera de la ventana permitida.');

    const { rows: optionRows } = await client.query<{ default_capacity_per_day: number; available_days: number[]; product_available_days: number[] }>(
      `SELECT po.default_capacity_per_day, po.available_days, p.available_days AS product_available_days
         FROM product_options po JOIN products p ON p.id = po.product_id WHERE po.id = $1 LIMIT 1`,
      [row.option_id],
    );
    const option = optionRows[0];
    if (!option) throw new RouteValidationError(404, 'Opción no encontrada');

    if (!isOperatingDay(new_date, option.available_days, option.product_available_days)) {
      throw new RouteValidationError(400, 'El servicio no opera ese día de la semana.');
    }
    const windowErr = await bookingWindowError(new_date, { cutoff: true });
    if (windowErr) throw new RouteValidationError(windowErr.status, windowErr.message);

    // Ampliaciones pendientes (sin cobrar todavía): hoy reservan cupo en la fecha VIEJA.
    // Si no las movemos junto con la orden, ese pax queda reservado en la fecha vieja (cupo
    // fantasma) y cuando se cobre el link se fusiona a la fecha nueva sin haber pasado por
    // ningún chequeo de cupo ahí — hay que contarlas en el chequeo de la fecha nueva y
    // moverlas junto con la orden.
    const { rows: pendingAddons } = await client.query<{ extra_adults: number; extra_children: number }>(
      `SELECT extra_adults, extra_children FROM order_addons WHERE order_id = $1 AND status = 'pending'`,
      [row.order_id],
    );
    const addonPax = pendingAddons.reduce((sum, a) => sum + a.extra_adults + a.extra_children, 0);

    // Chequeo autoritativo con lock — reemplaza el pre-chequeo no transaccional de antes.
    await checkAvailabilityTxLocked(client, row.option_id, option.default_capacity_per_day, new_date, row.adults + row.children + addonPax);

    const { rowCount } = await client.query(
      `UPDATE order_items SET service_date = $1 WHERE id = $2 AND service_date = $3`,
      [new_date, row.item_id, row.service_date],
    );
    if (!rowCount) throw new ConcurrentModificationError();

    if (pendingAddons.length > 0) {
      await client.query(
        `UPDATE order_addons SET service_date = $1 WHERE order_id = $2 AND status = 'pending'`,
        [new_date, row.order_id],
      );
    }

    await client.query('COMMIT');

    await logPaymentEvent(row.order_id, 'order_rescheduled', null, {
      prev_date: row.service_date, new_date, actor: memberCheck.byAdmin ? 'admin' : 'seller',
      seller_member_id: memberCheck.memberId, seller_member_name: memberCheck.memberName,
      reason: reason ?? null, notify: notify_customer ?? true,
    });

    sendOrderRescheduledNotifications(row.order_id, row.service_date, new_date, reason ?? null, 'seller', { notifyCustomer: notify_customer !== false }).catch((e) =>
      console.error('[email] reschedule notification failed for order', row.order_id, e),
    );

    res.json({ data: { ok: true, prev_date: row.service_date, new_date } });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => { /* la conexión puede haber quedado inservible */ });
    if (err instanceof RouteValidationError) {
      return res.status(err.status).json({ error: err.message });
    }
    if (err instanceof ConcurrentModificationError) {
      return res.status(409).json({ error: err.message });
    }
    next(err);
  } finally {
    client.release();
  }
});

// ─── Archivo del vendedor ─────────────────────────────────────────────────────
// Incluye automáticamente: canceladas, reintegradas, vencidas, fallidas y rendidas.

const sellerArchiveQuery = z.object({
  page:      z.coerce.number().int().min(1).optional(),
  limit:     z.coerce.number().int().min(1).max(100).optional(),
  status:    z.enum(['cancelled', 'refunded', 'expired', 'settled']).optional(),
  search:    z.string().max(120).optional(),
  member_id: z.coerce.number().int().optional(),
  order:     z.string().uuid().optional(),
  from:      z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to:        z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

// GET /api/seller/me/orders/archive
sellerRouter.get('/me/orders/archive', async (req, res, next) => {
  try {
    const parsed = sellerArchiveQuery.safeParse(req.query);
    if (!parsed.success) return res.status(400).json({ error: 'Filtros inválidos', details: parsed.error.flatten() });
    const { member_id, ...rest } = parsed.data;
    const result = await listSellerArchive(req.seller!.sellerId, { ...rest, memberId: member_id });
    res.json({ data: result });
  } catch (err) { next(err); }
});

// POST /api/seller/me/orders/:publicId/restore — restaura una orden archivada por el admin (solo si es propia)
sellerRouter.post('/me/orders/:publicId/restore', async (req, res, next) => {
  try {
    const publicId = req.params.publicId;
    if (!/^[0-9a-f-]{8,40}$/i.test(publicId)) return res.status(400).json({ error: 'Invalid id' });

    const restored = await restoreFromSellerArchive(publicId, req.seller!.sellerId);
    if (restored === 0) return res.status(404).json({ error: 'No encontrada o no archivada' });

    res.json({ data: { ok: true } });
  } catch (err) { next(err); }
});

// POST /api/seller/me/orders/:publicId/archive — archiva a mano una orden que el
// vendedor había restaurado, o una terminal (cancelada/reintegrada/vencida/fallida)
// que todavía no se archivó sola (ver archiveBySeller).
sellerRouter.post('/me/orders/:publicId/archive', async (req, res, next) => {
  try {
    const publicId = req.params.publicId;
    if (!/^[0-9a-f-]{8,40}$/i.test(publicId)) return res.status(400).json({ error: 'Invalid id' });

    const archived = await archiveBySeller(publicId, req.seller!.sellerId);
    if (archived === 0) return res.status(404).json({ error: 'No encontrada o no se puede archivar en este estado' });

    res.json({ data: { ok: true } });
  } catch (err) { next(err); }
});

// GET /api/seller/me/orders/archive/download — CSV del archivo
sellerRouter.get('/me/orders/archive/download', async (req, res, next) => {
  try {
    const parsed = sellerArchiveQuery.safeParse(req.query);
    if (!parsed.success) return res.status(400).json({ error: 'Filtros inválidos' });
    const { member_id, ...rest } = parsed.data;
    const result = await listSellerArchive(req.seller!.sellerId, { ...rest, memberId: member_id, page: 1, limit: 5000 });
    const escape = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const header = ['public_id', 'status', 'customer_name', 'customer_email', 'total_usd', 'total_ars', 'payment_method', 'product_name', 'option_name', 'service_date', 'adults', 'children', 'infants', 'created_at', 'archived_at'].join(',');
    const lines = result.orders.map((r) =>
      [r.public_id, r.status, r.customer_name, r.customer_email, r.total_usd, r.total_ars, r.payment_method, r.product_name, r.option_name, r.service_date, r.adults, r.children, r.infants, r.created_at, r.archived_at]
        .map(escape).join(','),
    );
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="archivo-mis-ventas.csv"');
    res.send([header, ...lines].join('\n'));
  } catch (err) { next(err); }
});

// GET /api/seller/me/faq — preguntas frecuentes para el portal del vendedor
sellerRouter.get('/me/faq', async (_req, res, next) => {
  try {
    res.json({ data: await getSellerFaq() });
  } catch (err) { next(err); }
});

// GET /api/seller/me/operation-windows — ventanas horarias de modificación y cancelación
sellerRouter.get('/me/operation-windows', async (_req, res, next) => {
  try {
    const [modify, cancel] = await Promise.all([getModifyWindow(), getCancelWindow()]);
    res.json({ data: { modify, cancel } });
  } catch (err) { next(err); }
});

// GET /api/seller/me/settings — panel de "Configuración": todo lo que el admin define y el
// vendedor necesita tener siempre a mano (tipo de cambio, ventanas de modificar/cancelar,
// archivado automático, horario límite de reservas), en un solo llamado.
sellerRouter.get('/me/settings', async (_req, res, next) => {
  try {
    const [rate, rateMode, modify, cancel, cutoff, archiveRetentionDays] = await Promise.all([
      getExchangeRate().catch(() => null),
      getExchangeRateMode(),
      getModifyWindow(),
      getCancelWindow(),
      getSameDayCutoff(),
      getArchiveRetentionDays(),
    ]);
    res.json({
      data: {
        exchange_rate: rate,
        exchange_rate_mode: rateMode,
        modify_window_hours: modify,
        cancel_window_hours: cancel,
        same_day_booking_cutoff: cutoff,
        auto_archive_enabled: archiveRetentionDays !== null,
        archive_retention_days: archiveRetentionDays,
      },
    });
  } catch (err) { next(err); }
});

// ─── Notificaciones del vendedor ─────────────────────────
// GET /api/seller/me/notifications — lista las últimas 50
sellerRouter.get('/me/notifications', async (req, res, next) => {
  try {
    const notifications = await listNotifications(req.seller!.sellerId);
    res.json({ data: notifications });
  } catch (err) { next(err); }
});

// PATCH /api/seller/me/notifications/read-all — marca todas como leídas
sellerRouter.patch('/me/notifications/read-all', async (req, res, next) => {
  try {
    const updated = await markAllRead(req.seller!.sellerId);
    res.json({ data: { updated } });
  } catch (err) { next(err); }
});

// GET /api/seller/me/notifications/unread-count — conteo rápido (sin marcar leído)
sellerRouter.get('/me/notifications/unread-count', async (req, res, next) => {
  try {
    const count = await getUnreadCount(req.seller!.sellerId);
    res.json({ data: { count } });
  } catch (err) { next(err); }
});

// DELETE /api/seller/me/notifications/:id — elimina una notificación propia
sellerRouter.delete('/me/notifications/:id', async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'ID inválido' });
    const deleted = await deleteNotification(id, req.seller!.sellerId);
    if (!deleted) return res.status(404).json({ error: 'Notificación no encontrada' });
    res.json({ data: { ok: true } });
  } catch (err) { next(err); }
});
