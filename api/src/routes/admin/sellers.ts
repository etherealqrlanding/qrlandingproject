import { Router } from 'express';
import { z } from 'zod';
import { WELCOME_MODES, cleanPublicName, welcomeInputError } from '../../services/sellerWelcomeLogic.js';
import { isSellerOnline } from '../../services/sseNotifier.js';
import QRCode from 'qrcode';
import {
  createSeller, deactivateSeller, deleteSeller, getSeller, listSellerOrders,
  generateFreeSellerAlias, listSellersWithStats, markCommissionsPaid, markNetSettled, ordersWithPendingAddon, updateSeller,
} from '../../repos/sellers.js';
import { config } from '../../config.js';
import { supabaseAdmin } from '../../services/supabase.js';
import { pool } from '../../db.js';
import { hashPin } from '../../services/pin.js';
import { listSellerMemberStats, resetSellerMemberPinByAdmin, getSellerPeriodStats } from '../../repos/sellerMembers.js';
import { requireRole } from '../../middleware/requireAdmin.js';
import { sendSellerPortalInvite, sendSellerPasswordReset, sendSellerCommissionPaid, sendNetSettledConfirmation } from '../../services/email.js';
import { createCommissionPaidNotification, createNetSettledNotification } from '../../repos/notifications.js';
import { buildPortalAuthLink } from '../../services/authLinkLogic.js';
import { isValidAlias, normalizeAlias } from '../../services/sellerAliasLogic.js';
import { sellerQrUrl } from '../../services/sellerQrLogic.js';

export const adminSellersRouter = Router();

const sellerSchema = z.object({
  code: z.string().regex(/^[A-Za-z0-9_-]{3,32}$/, 'Solo letras, números, guion y guion bajo (3-32)'),
  // Lo que se escribe o dicta ("Foco Toró") se lleva a la forma canónica antes de validar.
  alias: z.string().max(40).transform(normalizeAlias)
    .refine(isValidAlias, 'El alias son dos palabras en minúsculas separadas por un punto, por ejemplo foco.toro').optional(),
  name: z.string().min(2).max(160),
  contact_email: z.string().email().max(160).optional().nullable(),
  contact_phone: z.string().max(40).optional().nullable(),
  kind: z.string().max(40).optional().nullable(),
  // Ya no es la fuente de verdad de la comisión (ver product_kind_commission_adjustments +
  // settings.seller_kind_base_commission) -- se acepta si alguien todavía lo manda, pero
  // el admin ya no lo edita desde la UI.
  commission_percent: z.number().min(0).max(100).optional(),
  notes: z.string().max(1000).optional().nullable(),
  is_active: z.boolean().optional(),
  is_permanent: z.boolean().optional(),
  card_enabled: z.boolean().optional(),
  is_house: z.boolean().optional(),
  landing_customization_enabled: z.boolean().optional(),
  team_enabled: z.boolean().optional(),
  team_pin_required: z.boolean().optional(),
  // Botón flotante de WhatsApp en su portal, para contactarnos rápido -- lo habilita
  // el admin solo para recomendadores más estables/de confianza.
  whatsapp_button_enabled: z.boolean().optional(),
  // Qué ve el pasajero al escanear su QR (migr. 088): independiente del Perfil (que es de comisión).
  welcome_mode: z.enum(WELCOME_MODES).optional(),
  public_name: z.string().max(60).transform(cleanPublicName).nullable().optional(),
});

adminSellersRouter.get('/', async (_req, res, next) => {
  try {
    const rows = await listSellersWithStats();
    // "En línea" = tiene el portal abierto ahora (conexión de avisos en vivo); no se guarda en la base.
    res.json({ data: rows.map((r) => ({ ...r, online: isSellerOnline(r.id) })) });
  } catch (err) { next(err); }
});

// Sugiere un alias libre al azar. NO lo guarda: el admin lo ve en el formulario y recién se aplica al guardar (cambiarle
// el alias a un recomendador que ya lo repartió deja de valer el anterior; por eso va con confirmación en el panel).
// Va antes de '/:id' para que "alias" no se tome como un id.
adminSellersRouter.get('/alias/suggest', async (_req, res, next) => {
  try {
    res.json({ data: { alias: await generateFreeSellerAlias() } });
  } catch (err) { next(err); }
});

adminSellersRouter.get('/:id', async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid id' });
    const seller = await getSeller(id);
    if (!seller) return res.status(404).json({ error: 'Not found' });
    res.json({ data: { ...seller, online: isSellerOnline(id) } });
  } catch (err) { next(err); }
});

// Un contact_email de vendedor eventualmente se convierte en el email real de su cuenta
// de Supabase Auth (ver /invite más abajo) — si ya lo tiene otro admin o vendedor, avisamos
// acá mismo al guardar en vez de dejar que explote recién cuando alguien apriete "invitar".
async function findEmailOwner(
  email: string,
  excludeSellerId?: number,
): Promise<{ kind: 'admin' | 'seller'; label: string } | null> {
  const [adminRows, sellerRows] = await Promise.all([
    pool.query<{ email: string }>(`SELECT email FROM admin_users WHERE LOWER(email) = LOWER($1) LIMIT 1`, [email]),
    pool.query<{ id: number; name: string }>(
      `SELECT id, name FROM sellers WHERE LOWER(contact_email) = LOWER($1) AND id <> $2 LIMIT 1`,
      [email, excludeSellerId ?? -1],
    ),
  ]);
  if (adminRows.rows[0]) return { kind: 'admin', label: `el admin ${adminRows.rows[0].email}` };
  if (sellerRows.rows[0]) return { kind: 'seller', label: `el recomendador "${sellerRows.rows[0].name}"` };
  return null;
}

// 23505 = valor repetido: dice cuál (alias o código) para que el admin sepa qué cambiar.
function uniqueViolationMessage(err: unknown): string {
  const c = (err as { constraint?: string }).constraint ?? '';
  if (/historial/.test(c)) return 'Ese alias lo tuvo otro recomendador y no se puede reutilizar (sus links viejos siguen funcionando). Probá con otro o pedí una sugerencia.';
  if (/retirado/.test(c)) return 'Ese código perteneció a un recomendador borrado y no se puede reutilizar: sus QR impresos le acreditarían las ventas a otra persona.';
  return /alias/.test(c)
    ? 'Ese alias ya lo usa otro recomendador. Probá con otro o pedí una sugerencia.'
    : 'Ya existe un recomendador con ese código';
}

adminSellersRouter.post('/', async (req, res, next) => {
  try {
    const parsed = sellerSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid input', details: parsed.error.flatten() });
    if (parsed.data.contact_email) {
      const owner = await findEmailOwner(parsed.data.contact_email);
      if (owner) {
        return res.status(409).json({ error: `Ese email ya está registrado para ${owner.label}. Usá un email exclusivo para este recomendador.` });
      }
    }
    const welcomeErr = welcomeInputError(parsed.data.welcome_mode ?? 'neutro', parsed.data.public_name ?? null);
    if (welcomeErr) return res.status(400).json({ error: welcomeErr });
    const id = await createSeller(parsed.data);
    const seller = await getSeller(id);
    res.status(201).json({ data: seller });
  } catch (err) {
    if ((err as { code?: string }).code === '23505') {
      return res.status(409).json({ error: uniqueViolationMessage(err) });
    }
    next(err);
  }
});

adminSellersRouter.patch('/:id', async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid id' });
    const parsed = sellerSchema.partial().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid input', details: parsed.error.flatten() });
    // El código va en los QR ya impresos: cambiarlo los rompería todos. El panel no lo permite y la API tampoco (si llega
    // el mismo valor que ya tiene, se ignora).
    if (parsed.data.code !== undefined) {
      const actual = await getSeller(id);
      if (!actual) return res.status(404).json({ error: 'Not found' });
      if (actual.code !== parsed.data.code) {
        return res.status(400).json({ error: 'El código del recomendador no se puede cambiar: está impreso en sus QR y dejarían de funcionar. Si hace falta uno nuevo, desactivalo y creá otro recomendador.' });
      }
      delete parsed.data.code;
    }
    // Solo valida si el email realmente está cambiando — evita falsos positivos al re-guardar
    // sin tocarlo (ej. alguien con doble rol admin+vendedor por el mismo email, ya aceptado).
    if (parsed.data.contact_email) {
      const current = await getSeller(id);
      if (current && current.contact_email?.toLowerCase() !== parsed.data.contact_email.toLowerCase()) {
        const owner = await findEmailOwner(parsed.data.contact_email, id);
        if (owner) {
          return res.status(409).json({ error: `Ese email ya está registrado para ${owner.label}. Usá un email exclusivo para este recomendador.` });
        }
      }
    }
    // Nunca pueden quedar los dos medios de pago apagados a la vez -- calculamos el
    // estado resultante (lo que cambia + lo que ya tenía) antes de guardar, para dar un
    // error claro acá en vez de que reviente en el constraint de la base.
    if (parsed.data.is_permanent === false || parsed.data.card_enabled === false) {
      const current = await getSeller(id);
      if (!current) return res.status(404).json({ error: 'Not found' });
      const willBePermanent = parsed.data.is_permanent ?? current.is_permanent;
      const willBeCardEnabled = parsed.data.card_enabled ?? current.card_enabled;
      if (!willBePermanent && !willBeCardEnabled) {
        return res.status(400).json({ error: 'Tiene que quedar al menos un medio de pago habilitado (Tarjeta o Pago manual).' });
      }
    }
    // Presentación al pasajero: se valida el estado RESULTANTE (lo que cambia + lo que ya tenía).
    if (parsed.data.welcome_mode !== undefined || parsed.data.public_name !== undefined) {
      const current = await getSeller(id);
      if (!current) return res.status(404).json({ error: 'Not found' });
      const mode = parsed.data.welcome_mode ?? current.welcome_mode;
      const pname = parsed.data.public_name !== undefined ? parsed.data.public_name : current.public_name;
      const welcomeErr = welcomeInputError(mode, pname ?? null);
      if (welcomeErr) return res.status(400).json({ error: welcomeErr });
    }
    const ok = await updateSeller(id, parsed.data);
    if (!ok) return res.status(404).json({ error: 'Not found' });
    const seller = await getSeller(id);
    res.json({ data: seller ? { ...seller, online: isSellerOnline(id) } : seller });
  } catch (err) {
    if ((err as { code?: string }).code === '23505') return res.status(409).json({ error: uniqueViolationMessage(err) });
    next(err);
  }
});

adminSellersRouter.delete('/:id', async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid id' });
    const ok = await deactivateSeller(id);
    if (!ok) return res.status(404).json({ error: 'Not found' });
    res.json({ data: { ok: true } });
  } catch (err) { next(err); }
});

// DELETE /api/admin/sellers/:id/permanent — elimina definitivamente el registro.
// Sin ?force=true: falla con 409 si el vendedor tiene ventas (incluye el conteo en details).
// Con ?force=true: borra también todas las ventas que trajo (cascada).
adminSellersRouter.delete('/:id/permanent', async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid id' });
    // Borrar a un recomendador con ventas borraba también esas ventas (y sus liquidaciones): ya no se permite por la API. Hay que
    // desactivarlo; sus QR y sus ventas históricas se conservan.
    if (req.query.force === 'true') {
      return res.status(403).json({ error: 'No se puede borrar un recomendador junto con sus ventas. Desactivalo: sus ventas, liquidaciones y QR se conservan.' });
    }

    const result = await deleteSeller(id, { force: false });
    if (!result.deleted) return res.status(404).json({ error: 'Not found' });

    // Si tenía cuenta en Supabase Auth, la eliminamos también
    if (result.supabase_user_id) {
      await supabaseAdmin.auth.admin.deleteUser(result.supabase_user_id).catch((err) => {
        console.warn('No se pudo eliminar el usuario de Supabase Auth:', err);
      });
    }

    res.json({ data: { ok: true, deleted_orders: result.deleted_orders } });
  } catch (err) {
    if ((err as Error & { code?: string }).code === 'HAS_ORDERS') {
      const orderCount = (err as Error & { orderCount?: number }).orderCount ?? 0;
      return res.status(409).json({ error: (err as Error).message, details: { order_count: orderCount } });  // el front muestra el motivo y sugiere desactivar
    }
    next(err);
  }
});

// ─── PIN de administrador (equipo/Mi equipo del vendedor) ─
// Solo nosotros lo cargamos/reseteamos acá. Sin este PIN, el vendedor no puede
// crear ni editar sub-vendedores en su portal — ver requireMemberIfTeamExists
// y routes/seller/members.ts. Restringido a super_admin: es la llave maestra de
// todo "Mi equipo" de esa cuenta, no algo que cualquier operador deba poder tocar.
const setAdminPinSchema = z.object({
  admin_pin: z.string().regex(/^\d{4,6}$/, 'El PIN debe tener entre 4 y 6 dígitos'),
});

adminSellersRouter.post('/:id/admin-pin', requireRole('super_admin'), async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid id' });
    const parsed = setAdminPinSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid input', details: parsed.error.flatten() });

    const { rowCount } = await pool.query(
      `UPDATE sellers SET admin_pin_hash = $1, updated_at = NOW() WHERE id = $2`,
      [hashPin(parsed.data.admin_pin), id],
    );
    if (!rowCount) return res.status(404).json({ error: 'Not found' });
    res.json({ data: { ok: true } });
  } catch (err) { next(err); }
});

// GET /api/admin/sellers/:id/members — sub-vendedores (ej. conserjes) que el vendedor
// cargó en su equipo, con sus ventas atribuidas. Solo lectura: el admin no crea ni
// edita miembros acá (eso lo autogestiona el vendedor con su PIN admin).
adminSellersRouter.get('/:id/members', async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid id' });
    const rows = await listSellerMemberStats(id);
    res.json({ data: rows });
  } catch (err) { next(err); }
});

const periodStatsSchema = z.object({
  member_id: z.coerce.number().int().positive().optional(),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

// GET /api/admin/sellers/:id/stats — mismas métricas que /members pero con paridad
// completa a GET /me del portal del vendedor (facturación/comisión/neto a rendir),
// recortable por sub-vendedor y/o período. Espejo de GET /me/stats del lado seller
// (misma función de repo, acá con el :id de la URL en vez del seller de la sesión).
adminSellersRouter.get('/:id/stats', async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid id' });
    const parsed = periodStatsSchema.safeParse(req.query);
    if (!parsed.success) return res.status(400).json({ error: 'Parámetros inválidos' });
    const { member_id, from, to } = parsed.data;
    const stats = await getSellerPeriodStats(id, { memberId: member_id, from, to });
    res.json({ data: stats });
  } catch (err) { next(err); }
});

// POST /api/admin/sellers/:id/members/:memberId/reset-pin — blanqueo de emergencia:
// le genera un PIN nuevo a un sub-vendedor puntual sin pasar por el vendedor (ni su
// PIN de administrador ni el email de la persona). Para cuando el equipo quedó
// bloqueado (perdió el PIN, no tiene email cargado). Restringido a super_admin.
adminSellersRouter.post('/:id/members/:memberId/reset-pin', requireRole('super_admin'), async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const memberId = Number(req.params.memberId);
    if (!Number.isInteger(id) || id <= 0 || !Number.isInteger(memberId) || memberId <= 0) {
      return res.status(400).json({ error: 'Invalid id' });
    }
    const result = await resetSellerMemberPinByAdmin(id, memberId);
    if (!result) return res.status(404).json({ error: 'Not found' });
    res.json({ data: result });
  } catch (err) { next(err); }
});

// ─── Órdenes atribuidas ──────────────────────────────────
adminSellersRouter.get('/:id/orders', async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid id' });
    const status = typeof req.query.status === 'string' ? req.query.status : undefined;
    const settlement = req.query.settlement === 'pending' || req.query.settlement === 'settled'
      ? req.query.settlement
      : undefined;
    const rows = await listSellerOrders(id, { status, settlement });
    res.json({ data: rows });
  } catch (err) { next(err); }
});

// ─── Marcar comisiones como pagadas ──────────────────────
const markPaidSchema = z.object({
  order_ids: z.array(z.number().int().positive()).min(1).max(500),
});

adminSellersRouter.post('/:id/commissions/mark-paid', async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid id' });
    const parsed = markPaidSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid input', details: parsed.error.flatten() });
    // Los totales son SOLO de las órdenes que esta operación liquidó (ver markCommissionsPaid).
    const result = await markCommissionsPaid(id, parsed.data.order_ids);
    const updated = result.count;

    if (updated > 0) {
      const { totalArs, totalUsd } = result;

      // Notificación in-app (fire-and-forget)
      createCommissionPaidNotification(id, result.orderIds, totalArs, totalUsd)
        .catch((e) => console.error('[notif] createCommissionPaidNotification failed:', e));

      // Email al vendedor + copia al admin, informando que se confirmó el pago.
      const seller = await getSeller(id);
      if (seller?.contact_email) {
        sendSellerCommissionPaid({
          sellerId: id,
          sellerName: seller.name,
          sellerEmail: seller.contact_email,
          ordersCount: updated,
          totalCommissionUsd: totalUsd,
          totalCommissionArs: totalArs,
          portalUrl: `${config.WEB_ORIGIN}/seller/ventas`,
        }).catch((e) => console.error('[email] sendSellerCommissionPaid failed:', e));
      }
    }

    res.json({ data: { updated } });
  } catch (err) { next(err); }
});

// ─── Efectivo: marcar neto como rendido por el vendedor ──
adminSellersRouter.post('/:id/net-settlements/mark-settled', async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid id' });
    const parsed = markPaidSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid input', details: parsed.error.flatten() });
    // Neto SOLO de las órdenes que esta operación marcó como rendidas (ver markNetSettled).
    const blocked = await ordersWithPendingAddon(id, parsed.data.order_ids);
    if (blocked.length > 0) {
      return res.status(409).json({
        error: `Hay ampliaciones sin cobrar en ${blocked.join(', ')}. Cobralas o cancelalas antes de marcar el neto como rendido (no se marcó ninguna).`,
      });
    }
    const result = await markNetSettled(id, parsed.data.order_ids);
    const updated = result.count;

    if (updated > 0) {
      const totalNetArs = result.totalArs;
      createNetSettledNotification(id, result.orderIds, totalNetArs, result.totalUsd)
        .catch((e) => console.error('[notif] createNetSettledNotification failed:', e));

      // Email al vendedor + copia al admin, confirmando que la rendición en efectivo llegó.
      const seller = await getSeller(id);
      if (seller?.contact_email) {
        sendNetSettledConfirmation({
          sellerId: id,
          sellerName: seller.name,
          sellerEmail: seller.contact_email,
          ordersCount: updated,
          totalNetUsd: result.totalUsd,
          totalNetArs,
          portalUrl: `${config.WEB_ORIGIN}/seller/ventas`,
        }).catch((e) => console.error('[email] sendNetSettledConfirmation failed:', e));
      }
    }

    res.json({ data: { updated } });
  } catch (err) { next(err); }
});

// ─── Invitación al portal self-service ───────────────────
// POST /api/admin/sellers/:id/invite
// Genera el link via Supabase Admin (sin enviar email desde Supabase — evita rate limit)
// y lo envía nosotros mismos via Resend.
adminSellersRouter.post('/:id/invite', async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid id' });

    const seller = await getSeller(id);
    if (!seller) return res.status(404).json({ error: 'Not found' });
    if (!seller.contact_email) return res.status(400).json({ error: 'El recomendador no tiene email de contacto registrado' });
    if (!seller.is_active) return res.status(400).json({ error: 'El recomendador está inactivo' });

    const portalUrl = `${config.WEB_ORIGIN.replace(/\/$/, '')}/seller/login`;

    if (seller.supabase_user_id) {
      // Guardia de seguridad: antes de reusar el supabase_user_id guardado, confirmamos
      // que sigue siendo realmente la cuenta de ESTE vendedor. Si por un dato viejo/mal
      // cargado terminó apuntando a otra cuenta real (un admin u otro vendedor con un
      // email distinto), el paso de abajo le pisaría el email a esa cuenta ajena y le
      // robaría el login. Si coincide el email (misma persona con doble rol admin+
      // vendedor), no hay problema y seguimos normal.
      const [adminOwner, sellerOwner] = await Promise.all([
        pool.query<{ email: string }>(`SELECT email FROM admin_users WHERE id = $1 LIMIT 1`, [seller.supabase_user_id]),
        pool.query<{ id: number; contact_email: string | null }>(
          `SELECT id, contact_email FROM sellers WHERE supabase_user_id = $1 AND id <> $2 LIMIT 1`,
          [seller.supabase_user_id, id],
        ),
      ]);
      const conflictingAdmin = adminOwner.rows[0] && adminOwner.rows[0].email !== seller.contact_email
        ? adminOwner.rows[0] : null;
      const conflictingSeller = sellerOwner.rows[0] && sellerOwner.rows[0].contact_email !== seller.contact_email
        ? sellerOwner.rows[0] : null;
      if (conflictingAdmin || conflictingSeller) {
        return res.status(409).json({
          error: `El acceso guardado para este recomendador está vinculado a otra cuenta real (${
            conflictingAdmin ? `admin ${conflictingAdmin.email}` : `recomendador #${conflictingSeller!.id}`
          }) — reenviar la invitación le pisaría el login a esa persona. Contactá a soporte técnico para corregir el vínculo antes de continuar.`,
        });
      }

      // Ya tiene cuenta. Sincronizamos el email del usuario de Auth con el contact_email
      // actual: si se cambió el email después de crear la cuenta, el usuario de Auth
      // seguía con el viejo y el recovery fallaba con "User with this email not found".
      const { error: syncErr } = await supabaseAdmin.auth.admin.updateUserById(seller.supabase_user_id, {
        email: seller.contact_email,
        email_confirm: true,
      });
      if (syncErr) {
        return res.status(409).json({
          error: `No se pudo asignar el email "${seller.contact_email}" al portal del recomendador: ${syncErr.message}. Es probable que ya esté en uso por otro usuario (el admin u otro recomendador). Usá un email exclusivo para este recomendador.`,
        });
      }

      // Ya tiene cuenta — generar link de reset
      const { data: linkData, error: linkError } = await supabaseAdmin.auth.admin.generateLink({
        type: 'recovery',
        email: seller.contact_email,
        options: { redirectTo: portalUrl },
      });
      if (linkError) return res.status(400).json({ error: linkError.message });

      // Esperamos el envío para reportar si realmente salió (no fire-and-forget).
      const emailResult = await sendSellerPasswordReset(seller.name, seller.contact_email, buildPortalAuthLink(portalUrl, linkData.properties));

      return res.json({
        data: {
          ok: true,
          action: 'password_reset_sent',
          link: buildPortalAuthLink(portalUrl, linkData.properties),
          email_sent: emailResult.sent,
          email_error: emailResult.error ?? null,
        },
      });
    }

    // Sin cuenta — generar invite link
    const { data: linkData, error: linkError } = await supabaseAdmin.auth.admin.generateLink({
      type: 'invite',
      email: seller.contact_email,
      options: {
        redirectTo: portalUrl,
        data: { seller_id: id, seller_name: seller.name, role: 'seller' },
      },
    });
    if (linkError) {
      return res.status(409).json({
        error: `No se pudo generar la invitación para "${seller.contact_email}": ${linkError.message}. Puede que ese email ya esté registrado como otro usuario (el admin u otro recomendador). Usá un email exclusivo para este recomendador.`,
      });
    }

    // Vincular el user_id generado por Supabase al seller
    await pool.query(
      `UPDATE sellers SET supabase_user_id = $1, updated_at = NOW() WHERE id = $2`,
      [linkData.user.id, id],
    );

    // Esperamos el envío para reportar si realmente salió (no fire-and-forget).
    const emailResult = await sendSellerPortalInvite(seller.name, seller.contact_email, buildPortalAuthLink(portalUrl, linkData.properties));

    res.json({
      data: {
        ok: true,
        action: 'invite_sent',
        link: buildPortalAuthLink(portalUrl, linkData.properties),
        email_sent: emailResult.sent,
        email_error: emailResult.error ?? null,
      },
    });
  } catch (err) { next(err); }
});

// ─── Generador de QR ─────────────────────────────────────
// Devolvemos PNG por default. ?format=svg para vectorial. ?size=512 px (default 512).
adminSellersRouter.get('/:id/qr', async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid id' });
    const seller = await getSeller(id);
    if (!seller) return res.status(404).json({ error: 'Not found' });

    const format = req.query.format === 'svg' ? 'svg' : 'png';
    const size = Math.min(2048, Math.max(128, Number(req.query.size ?? 512)));

    // URL pública con el alias del vendedor (tangoqr.net/foco.toro). Siempre WEB_ORIGIN (no el origin del browser del
    // admin): así un QR generado durante una migración de dominio nunca queda apuntando al
    // dominio viejo solo porque el admin todavía tenía esa pestaña abierta.
    // El QR se imprime: apunta al CÓDIGO (permanente), no al alias (editable). Ver sellerQrLogic.ts.
    const target = sellerQrUrl(config.WEB_ORIGIN, seller.code);

    const qrOptions: QRCode.QRCodeToBufferOptions = {
      errorCorrectionLevel: 'M',
      margin: 2,
      width: size,
      color: { dark: '#0d0a0a', light: '#ffffff' },
    };

    if (format === 'svg') {
      const svg = await QRCode.toString(target, { ...qrOptions, type: 'svg' });
      res.setHeader('Content-Type', 'image/svg+xml');
      res.setHeader('Content-Disposition', `inline; filename="qr-${seller.alias}.svg"`);
      return res.send(svg);
    }

    const buf = await QRCode.toBuffer(target, qrOptions);
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Content-Disposition', `inline; filename="qr-${seller.alias}.png"`);
    res.send(buf);
  } catch (err) { next(err); }
});
