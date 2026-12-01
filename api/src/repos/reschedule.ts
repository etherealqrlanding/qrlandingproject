// Cambio de fecha de una reserva, para usar DENTRO de una transacción: solo, o junto con un cambio de
// pasajeros. Antes eran dos pedidos separados y, si el segundo fallaba, la fecha quedaba cambiada sin
// que el cliente se enterara (auditoría de pasajeros y fechas, 2026-12-01).
import type { PoolClient } from 'pg';
import { checkAvailabilityTxLocked } from './availability.js';
import { isOperatingDay } from '../services/operatingDayLogic.js';
import { todayInBuenosAires } from '../services/bookingWindowLogic.js';
import { bookingWindowError } from '../services/settings.js';
import { logPaymentEvent } from './orders.js';

export class RescheduleError extends Error {
  constructor(public status: number, message: string) { super(message); this.name = 'RescheduleError'; }
}

export interface DatePlan {
  orderId: number;
  itemId: number;
  prevDate: string;
  newDate: string;
}

/**
 * Toma el lock de cupo de la fecha destino. Las rutas que bloquean la fila de la orden antes de
 * validar (modificación con reintegro) lo piden primero: el orden en todo el sistema es cupo → fila.
 */
export async function lockDestinationDate(client: PoolClient, publicId: string, newDate: string): Promise<void> {
  const { rows } = await client.query<{ option_id: number }>(
    `SELECT oi.option_id FROM order_items oi JOIN orders o ON o.id = oi.order_id WHERE o.public_id = $1 ORDER BY oi.id LIMIT 1`,
    [publicId],
  );
  if (rows[0]) await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`${rows[0].option_id}:${newDate}`]);
}

/**
 * Valida la fecha destino y reserva el lock de cupo. No escribe nada.
 * `paxAfter` = adultos + menores que va a tener la reserva al terminar (si no viene, los actuales).
 * Devuelve null si no hay cambio de fecha.
 */
export async function planReschedule(
  client: PoolClient,
  input: { orderId: number; newDate?: string | null; paxAfter?: number; cutoff: boolean },
): Promise<DatePlan | null> {
  const { orderId, newDate, cutoff } = input;
  if (!newDate) return null;
  const { rows } = await client.query<{
    item_id: number; option_id: number; adults: number; children: number; service_date: string;
    default_capacity_per_day: number; available_days: number[]; product_available_days: number[];
  }>(
    `SELECT oi.id AS item_id, oi.option_id, oi.adults, oi.children, to_char(oi.service_date, 'YYYY-MM-DD') AS service_date,
            po.default_capacity_per_day, po.available_days, p.available_days AS product_available_days
       FROM order_items oi
       JOIN product_options po ON po.id = oi.option_id
       JOIN products p ON p.id = po.product_id
      WHERE oi.order_id = $1 ORDER BY oi.id LIMIT 1`,
    [orderId],
  );
  const row = rows[0];
  if (!row) throw new RescheduleError(404, 'Reserva no encontrada');
  if (row.service_date === newDate) return null;
  if (Number.isNaN(new Date(`${newDate}T00:00:00`).getTime())) throw new RescheduleError(400, 'Fecha inválida');
  if (newDate < todayInBuenosAires()) throw new RescheduleError(400, 'La fecha no puede ser pasada');
  if (!isOperatingDay(newDate, row.available_days, row.product_available_days)) {
    throw new RescheduleError(400, 'El servicio no opera ese día de la semana.');
  }
  const windowErr = await bookingWindowError(newDate, { cutoff });
  if (windowErr) throw new RescheduleError(windowErr.status, windowErr.message);

  // Las ampliaciones sin cobrar viajan con la orden: su cupo también tiene que entrar en la fecha nueva.
  const { rows: pending } = await client.query<{ pax: number }>(
    `SELECT COALESCE(SUM(extra_adults + extra_children), 0)::int AS pax FROM order_addons WHERE order_id = $1 AND status = 'pending'`,
    [orderId],
  );
  await checkAvailabilityTxLocked(
    client, row.option_id, row.default_capacity_per_day, newDate,
    (input.paxAfter ?? row.adults + row.children) + pending[0].pax,
  );
  return { orderId, itemId: row.item_id, prevDate: row.service_date, newDate };
}

/** Mueve la orden (y sus ampliaciones pendientes). Optimista: si otro cambió la fecha, no pisa. */
export async function moveOrderDate(client: PoolClient, plan: DatePlan): Promise<void> {
  const { rowCount } = await client.query(
    `UPDATE order_items SET service_date = $1 WHERE id = $2 AND service_date = $3`,
    [plan.newDate, plan.itemId, plan.prevDate],
  );
  if (!rowCount) throw new RescheduleError(409, 'La reserva cambió mientras tanto. Recargá y volvé a intentar.');
  await client.query(
    `UPDATE order_addons SET service_date = $1 WHERE order_id = $2 AND status = 'pending'`,
    [plan.newDate, plan.orderId],
  );
}

/** Deja el cambio de fecha en el historial (si lo hubo). */
export async function logDateChange(
  orderId: number,
  change: { prevDate: string; newDate: string } | null,
  extra: Record<string, unknown>,
): Promise<void> {
  if (change) await logPaymentEvent(orderId, 'order_rescheduled', null, { prev_date: change.prevDate, new_date: change.newDate, ...extra });
}
