// Avisos push (PWA) al celular del recomendador y del admin. Guarda las suscripciones de cada dispositivo y manda el
// aviso con `web-push`. Todo es "mejor esfuerzo": si algo falla se anota en el log y nunca interrumpe la operación que
// generó el aviso (una venta, un cobro). Sin claves VAPID los avisos push quedan apagados.
import webpush from 'web-push';
import { pool } from '../db.js';
import { config } from '../config.js';
import { isSubscriptionGone, sellerPush, adminPush, type AdminPushKind, type PushMessage } from './pushLogic.js';

export function pushEnabled(): boolean {
  return Boolean(config.VAPID_PUBLIC_KEY && config.VAPID_PRIVATE_KEY);
}

export function publicKey(): string | null {
  return pushEnabled() ? config.VAPID_PUBLIC_KEY! : null;
}

interface Target { id: number; endpoint: string; p256dh: string; auth: string }
type Sender = (sub: { endpoint: string; keys: { p256dh: string; auth: string } }, payload: string) => Promise<void>;

// Reemplazable en las pruebas (no se manda nada a Apple/Google desde la base local).
let sender: Sender = async (sub, payload) => {
  webpush.setVapidDetails(config.VAPID_SUBJECT, config.VAPID_PUBLIC_KEY!, config.VAPID_PRIVATE_KEY!);
  await webpush.sendNotification(sub, payload, { TTL: 60 * 60 * 12, urgency: 'high' });
};
export function setPushSender(fn: Sender): void { sender = fn; }

async function deliver(targets: Target[], msg: PushMessage): Promise<number> {
  const payload = JSON.stringify(msg);
  let sent = 0;
  await Promise.all(targets.map(async (t) => {
    try {
      await sender({ endpoint: t.endpoint, keys: { p256dh: t.p256dh, auth: t.auth } }, payload);
      sent += 1;
      await pool.query(`UPDATE push_subscriptions SET last_sent_at = NOW() WHERE id = $1`, [t.id]).catch(() => {});
    } catch (err) {
      const code = (err as { statusCode?: number }).statusCode;
      if (isSubscriptionGone(code)) {
        // El dispositivo ya no existe (app desinstalada o permiso quitado): se borra la suscripción.
        await pool.query(`DELETE FROM push_subscriptions WHERE id = $1`, [t.id]).catch(() => {});
      } else {
        console.error('[push] no se pudo enviar', code ?? '', (err as Error).message);
      }
    }
  }));
  return sent;
}

async function orderNumberOf(publicId: string | null | undefined): Promise<number | null> {
  if (!publicId || !/^[0-9a-f-]{8,40}$/i.test(publicId)) return null;
  const { rows } = await pool.query<{ n: number }>(`SELECT order_number AS n FROM orders WHERE public_id = $1`, [publicId]);
  return rows[0]?.n ?? null;
}

/** Aviso a todos los dispositivos de un recomendador a partir de su notificación del portal. */
export async function pushToSeller(sellerId: number, type: string, metadata: Record<string, unknown> | undefined): Promise<void> {
  if (!pushEnabled()) return;
  try {
    const { rows } = await pool.query<Target>(
      `SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE kind = 'seller' AND seller_id = $1`, [sellerId],
    );
    if (rows.length === 0) return;
    const publicId = typeof metadata?.order_public_id === 'string' ? metadata.order_public_id : null;
    const msg = sellerPush(type, await orderNumberOf(publicId), publicId);
    if (msg) await deliver(rows, msg);
  } catch (err) {
    console.error('[push] aviso al recomendador falló', (err as Error).message);
  }
}

/** Aviso a todos los dispositivos de los admins activos. */
export async function pushToAdmins(kind: AdminPushKind, orderPublicId?: string | null): Promise<void> {
  if (!pushEnabled()) return;
  try {
    const { rows } = await pool.query<Target>(
      `SELECT ps.id, ps.endpoint, ps.p256dh, ps.auth
         FROM push_subscriptions ps JOIN admin_users au ON au.id = ps.admin_id
        WHERE ps.kind = 'admin' AND au.is_active`,
    );
    if (rows.length === 0) return;
    await deliver(rows, adminPush(kind, await orderNumberOf(orderPublicId), orderPublicId));
  } catch (err) {
    console.error('[push] aviso al admin falló', (err as Error).message);
  }
}

/** Aviso de prueba a los dispositivos de ESTA cuenta, para comprobar que los avisos llegan. Devuelve cuántos se enviaron. */
export async function pushTest(who: { kind: 'seller'; sellerId: number } | { kind: 'admin'; adminId: string }): Promise<number> {
  if (!pushEnabled()) return 0;
  const { rows } = await pool.query<Target>(
    who.kind === 'seller'
      ? `SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE kind = 'seller' AND seller_id = $1`
      : `SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE kind = 'admin' AND admin_id = $1`,
    [who.kind === 'seller' ? who.sellerId : who.adminId],
  );
  if (rows.length === 0) return 0;
  return deliver(rows, {
    title: '✅ Los avisos funcionan',
    body: 'Así te vamos a avisar de lo que pase con tus reservas.',
    url: who.kind === 'seller' ? '/seller/notificaciones' : '/admin/settings',
    tag: 'prueba',
  });
}

export async function saveSubscription(
  who: { kind: 'seller'; sellerId: number } | { kind: 'admin'; adminId: string },
  sub: { endpoint: string; p256dh: string; auth: string },
  userAgent: string | null,
): Promise<void> {
  // Un mismo dispositivo = un endpoint: si cambia de cuenta, la fila pasa a la cuenta nueva.
  await pool.query(
    `INSERT INTO push_subscriptions (kind, seller_id, admin_id, endpoint, p256dh, auth, user_agent)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (endpoint) DO UPDATE
       SET kind = EXCLUDED.kind, seller_id = EXCLUDED.seller_id, admin_id = EXCLUDED.admin_id,
           p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth, user_agent = EXCLUDED.user_agent`,
    [who.kind, who.kind === 'seller' ? who.sellerId : null, who.kind === 'admin' ? who.adminId : null,
     sub.endpoint, sub.p256dh, sub.auth, userAgent ? userAgent.slice(0, 300) : null],
  );
}

export async function removeSubscription(
  who: { kind: 'seller'; sellerId: number } | { kind: 'admin'; adminId: string }, endpoint: string,
): Promise<void> {
  await pool.query(
    who.kind === 'seller'
      ? `DELETE FROM push_subscriptions WHERE endpoint = $1 AND seller_id = $2`
      : `DELETE FROM push_subscriptions WHERE endpoint = $1 AND admin_id = $2`,
    [endpoint, who.kind === 'seller' ? who.sellerId : who.adminId],
  );
}

export async function hasSubscription(
  who: { kind: 'seller'; sellerId: number } | { kind: 'admin'; adminId: string }, endpoint: string,
): Promise<boolean> {
  const { rows } = await pool.query(
    who.kind === 'seller'
      ? `SELECT 1 FROM push_subscriptions WHERE endpoint = $1 AND seller_id = $2`
      : `SELECT 1 FROM push_subscriptions WHERE endpoint = $1 AND admin_id = $2`,
    [endpoint, who.kind === 'seller' ? who.sellerId : who.adminId],
  );
  return rows.length > 0;
}
