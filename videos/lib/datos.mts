// Datos de ejemplo para los videos (todo inventado, base local): reservas en efectivo en distintos estados.
import { pool, sesion, SITIO } from './entorno.mts';

const PUERTO = 4995;
const diaBA = (mas: number) => new Date(Date.now() - 3 * 3600_000 + mas * 86_400_000).toISOString().slice(0, 10);

/** Crea una reserva en efectivo por la API del portal. `estado`: pendiente | cobrada | rendida. */
export async function reservaEjemplo(cliente: string, adultos: number, dias: number, estado: 'pendiente' | 'cobrada' | 'rendida', n: number) {
  const opcion = (await pool.query(`SELECT o.id FROM product_options o JOIN products p ON p.id = o.product_id WHERE p.name = 'Señor Tango' AND o.name_es = 'Cena Show Ejecutiva' LIMIT 1`)).rows[0].id;
  const s = sesion();
  const cab = { 'content-type': 'application/json', authorization: `Bearer ${s.access_token}`, 'x-forwarded-for': `10.7.0.${n}` };
  const r = await fetch(`http://localhost:${PUERTO}/api/seller/me/checkout`, {
    method: 'POST', headers: cab,
    body: JSON.stringify({ option_id: opcion, service_date: diaBA(dias), adults: adultos, children: 0, infants: 0, payment_method: 'cash',
      customer: { name: cliente, email: 'cliente-demo@ejemplo.com', nationality: 'Brasil' } }),
  });
  if (!r.ok) throw new Error(`alta ${r.status} ${await r.text()}`);
  const o = (await pool.query(`SELECT public_id, id FROM orders WHERE customer_name = $1 ORDER BY id DESC LIMIT 1`, [cliente])).rows[0];
  if (estado !== 'pendiente') {
    const c = await fetch(`http://localhost:${PUERTO}/api/seller/me/orders/${o.public_id}/collect`, { method: 'POST', headers: cab, body: JSON.stringify({ currency: 'ARS' }) });
    if (!c.ok) throw new Error(`cobro ${c.status} ${await c.text()}`);
  }
  if (estado === 'rendida') await pool.query(`UPDATE order_attributions SET net_settled_at = now() WHERE order_id = $1`, [o.id]);
  return o.public_id as string;
}

/** Convierte una reserva de ejemplo en una venta con tarjeta ya cobrada (para mostrar liquidaciones online). Solo base local. */
export async function ventaOnlineEjemplo(publicId: string, liquidada: boolean) {
  const o = (await pool.query(`SELECT id FROM orders WHERE public_id = $1`, [publicId])).rows[0];
  await pool.query(`UPDATE orders SET payment_method = 'mercadopago', card_provider = 'mercadopago', status = 'paid' WHERE id = $1`, [o.id]);
  await pool.query(`UPDATE order_attributions SET paid_to_seller_at = ${liquidada ? "now() - interval '3 days'" : 'NULL'}, net_settled_at = NULL WHERE order_id = $1`, [o.id]);
}

/** Pasa una venta de ejemplo al mes anterior, para que el Resumen tenga con qué comparar. Solo base local. */
export async function ventaMesAnterior(publicId: string) {
  await pool.query(`UPDATE orders SET paid_at = paid_at - interval '1 month' WHERE public_id = $1`, [publicId]);
  await pool.query(`UPDATE order_attributions SET net_settled_at = net_settled_at - interval '1 month' WHERE order_id = (SELECT id FROM orders WHERE public_id = $1)`, [publicId]);
}

/** Escaneos de ejemplo para la tarjeta «Escaneos de tu QR» (90 días inventados). No toca la base: solo lo ve este navegador. */
export async function escaneosEjemplo(page: any) {
  const porDia = [3, 5, 4, 7, 9, 12, 8, 4, 6, 5, 8, 11, 14, 9];
  const days = Array.from({ length: 90 }, (_, i) => ({ day: diaBA(i - 89), scans: porDia[i % 14] + Math.floor(i / 30) }));
  await page.route('**/api/seller/me/qr-scans', (r: any) => r.fulfill({ json: { data: { since: days[0].day, days } } }));
}

/** Cancela una reserva pendiente y la manda al Archivo (por la API del portal). Solo base local. */
export async function archivadaEjemplo(publicId: string, n: number) {
  const s = sesion();
  const cab = { 'content-type': 'application/json', authorization: `Bearer ${s.access_token}`, 'x-forwarded-for': `10.7.1.${n}` };
  const c = await fetch(`http://localhost:${PUERTO}/api/seller/me/orders/${publicId}/cancel`, { method: 'POST', headers: cab, body: JSON.stringify({ reason: 'El pasajero cambió de planes' }) });
  if (!c.ok) throw new Error(`cancelar ${c.status} ${await c.text()}`);
  const a = await fetch(`http://localhost:${PUERTO}/api/seller/me/orders/${publicId}/archive`, { method: 'POST', headers: cab });
  if (!a.ok) throw new Error(`archivar ${a.status} ${await a.text()}`);
}
