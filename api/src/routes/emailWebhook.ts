// POST /api/webhooks/resend — Resend avisa si un mail se entregó, rebotó, fue marcado como spam o quedó demorado.
//
// Por qué existe: el registro de mails (email_sent) solo dice que Resend ACEPTÓ el envío. Un voucher o un link de
// acceso que rebota dejaba a la persona sin recibirlo sin que nadie lo supiera. Acá cada aviso se anota en el historial
// de la orden (junto al "Mail enviado" que le corresponde) y los problemas le llegan al admin por mail.
//
// Autenticación: firma Standard Webhooks / Svix (headers svix-*), la misma verificación que el webhook de Nautt.
// Idempotente: Svix reintenta, así que un mismo aviso (svix-id) se procesa una sola vez.
import { Router, type Request } from 'express';
import { config } from '../config.js';
import { pool } from '../db.js';
import { webhookLimiter } from '../middleware/rateLimit.js';
import { logPaymentEvent } from '../repos/orders.js';
import { verifyStandardWebhookSignature } from '../services/webhookSignature.js';
import { deliveryEvent, needsAlert, parseResendEvent } from '../services/emailDeliveryLogic.js';
import { sendEmailDeliveryAlert } from '../services/email.js';

export const emailWebhookRouter = Router();

emailWebhookRouter.post('/resend', webhookLimiter, async (req, res, next) => {
  try {
    const secret = config.RESEND_WEBHOOK_SECRET;
    const rawBody = (req as Request & { rawBody?: Buffer }).rawBody;
    const svixId = req.header('svix-id');
    const ok = secret
      ? verifyStandardWebhookSignature({
          id: svixId, timestamp: req.header('svix-timestamp'), signature: req.header('svix-signature'), rawBody, secret,
        })
      : false;
    if (!ok) {
      await logPaymentEvent(null, 'email_webhook_unauthenticated', null, { configured: Boolean(secret), had_signature: Boolean(req.header('svix-signature')) }).catch(() => {});
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const parsed = parseResendEvent(req.body);
    if (!parsed) return res.status(200).json({ received: true });

    // Un mismo aviso reintentado no se procesa dos veces.
    const dup = await pool.query(`SELECT 1 FROM payment_events WHERE payload->>'svix_id' = $1 LIMIT 1`, [svixId]);
    if (dup.rows.length > 0) return res.status(200).json({ received: true, duplicate: true });

    // El envío original (si estaba ligado a una orden): de ahí salen la reserva, la audiencia y el asunto.
    const { rows } = await pool.query<{ order_id: number | null; payload: { audience?: string | null; subject?: string | null } }>(
      `SELECT order_id, payload FROM payment_events
        WHERE event_type = 'email_sent' AND payload->>'provider_id' = $1 ORDER BY created_at LIMIT 1`,
      [parsed.emailId],
    );
    const original = rows[0];

    // Un "entregado" de un mail sin reserva (invitaciones, recuperación de contraseña, alertas) no aporta nada.
    if (!original && !needsAlert(parsed)) return res.status(200).json({ received: true });

    const ev = deliveryEvent(parsed, original?.payload);
    await pool.query(
      `INSERT INTO payment_events (order_id, event_type, payload) VALUES ($1, $2, $3::jsonb)`,
      [original?.order_id ?? null, ev.eventType, JSON.stringify({ ...ev.payload, svix_id: svixId })],
    );

    // Alerta al admin. No se alerta por mails del propio admin ni por la alerta misma: si rebotaran, se haría un bucle.
    const esAlerta = (ev.payload.subject as string | null)?.startsWith('[URGENTE]');
    if (needsAlert(parsed) && original?.payload?.audience !== 'ADMIN' && !esAlerta) {
      let publicId: string | null = null;
      if (original?.order_id != null) {
        const o = await pool.query<{ public_id: string }>(`SELECT public_id FROM orders WHERE id = $1`, [original.order_id]);
        publicId = o.rows[0]?.public_id ?? null;
      }
      sendEmailDeliveryAlert({
        kind: parsed.kind as 'bounced' | 'complained' | 'failed',
        audience: original?.payload?.audience ?? null,
        subject: (ev.payload.subject as string | null) ?? null,
        reason: parsed.reason,
        orderPublicId: publicId,
      }).catch((e) => console.warn('[email-webhook] no se pudo avisar al admin:', e));
    }
    res.status(200).json({ received: true });
  } catch (err) { next(err); }
});
