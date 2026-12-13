import { pool } from '../db.js';
import { shouldTouchLastSeen } from './sellerPresenceLogic.js';

// Último momento en que ESTE proceso escribió last_seen_at de cada recomendador (solo para frenar escrituras).
const lastWritten = new Map<number, number>();

/** Guarda la última conexión del recomendador, sin bloquear el pedido ni romperlo si la base falla. */
export function touchSellerLastSeen(sellerId: number, force = false): void {
  const now = Date.now();
  if (!shouldTouchLastSeen(lastWritten.get(sellerId), now, force)) return;
  lastWritten.set(sellerId, now);
  pool.query('UPDATE sellers SET last_seen_at = NOW() WHERE id = $1', [sellerId])
    .catch((err) => console.warn('No se pudo guardar la última conexión del recomendador:', err));
}
