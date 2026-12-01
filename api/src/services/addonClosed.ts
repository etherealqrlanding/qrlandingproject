// Avisos cuando una ampliación pendiente se anula (la cancelan o vence). Antes no se enteraba nadie: el
// cliente había recibido "falta el pago" y el recomendador podía seguir queriendo cobrarla.
import { pool } from '../db.js';
import { createNotification } from '../repos/notifications.js';
import { sendAddonClosedNotifications } from './email.js';
import { paxWords } from './paxText.js';

export async function announceAddonClosed(
  addon: { id: number } | { publicId: string },
  by: 'admin' | 'seller' | 'auto',
): Promise<void> {
  const { rows } = await pool.query<{
    id: number; order_id: number; payment_method: string; extra_adults: number; extra_children: number; extra_infants: number;
    charge_ars: number; add_transfer: boolean; seller_id: number | null; customer_name: string; public_id: string; option_name: string;
  }>(
    `SELECT ad.id, ad.order_id, ad.payment_method, ad.extra_adults, ad.extra_children, ad.extra_infants,
            ad.charge_ars::float AS charge_ars, ad.add_transfer, a.seller_id, o.customer_name, o.public_id,
            oi.option_name_snapshot AS option_name
       FROM order_addons ad
       JOIN orders o ON o.id = ad.order_id
       JOIN order_items oi ON oi.order_id = o.id
       LEFT JOIN order_attributions a ON a.order_id = o.id
      WHERE ${'id' in addon ? 'ad.id = $1' : 'ad.public_id = $1'}
      ORDER BY oi.id LIMIT 1`,
    ['id' in addon ? addon.id : addon.publicId],
  );
  const r = rows[0];
  if (!r) return;
  const people = r.extra_adults + r.extra_children + r.extra_infants;
  const extras = people > 0 ? paxWords(r.extra_adults, r.extra_children, r.extra_infants) : 'traslado';

  // Si al crearla se eligió no avisarle al cliente, tampoco se le avisa que se anuló.
  const { rows: created } = await pool.query<{ notify: string | null }>(
    `SELECT payload->>'notify_customer' AS notify FROM payment_events
      WHERE order_id = $1 AND event_type = 'addon_cash_created' AND payload->>'addon_id' = $2 LIMIT 1`,
    [r.order_id, String(r.id)],
  );

  if (by !== 'seller' && r.seller_id != null) {
    await createNotification({
      seller_id: r.seller_id,
      type: 'addon_closed',
      title: 'Ampliación sin efecto',
      body: `La ampliación (${extras}) de la reserva de ${r.customer_name} para "${r.option_name}" ${by === 'auto' ? 'venció sin cobrarse' : 'fue cancelada por el equipo'}. No la cobres.`,
      metadata: { order_id: r.order_id, order_public_id: r.public_id },
    });
  }
  // El email "falta el pago" solo sale con las ampliaciones en efectivo; las de tarjeta las comparte el admin.
  if (r.payment_method === 'cash') {
    await sendAddonClosedNotifications(r.order_id, {
      extras, chargeArs: r.charge_ars, expired: by === 'auto', toCustomer: created[0]?.notify !== 'false',
    });
  }
}
