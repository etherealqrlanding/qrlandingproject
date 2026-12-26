// Escaneos del QR de cada recomendador (migr. 089): solo un total por día, sin datos del turista.
import { pool } from '../db.js';

const HOY = `(NOW() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date`;
/** Siempre alcanza para 30 días y los 30 anteriores (con los que se compara); para elegir fechas, hasta un año. */
const MIN_DIAS = 60;
const MAX_DIAS = 366;

/** Suma un escaneo de hoy. Un código que no existe o de un recomendador inactivo no suma nada. */
export async function addQrScan(code: string): Promise<void> {
  await pool.query(
    `INSERT INTO seller_qr_scans (seller_id, day, scans)
     SELECT id, ${HOY}, 1 FROM sellers WHERE code = $1 AND is_active = TRUE
     ON CONFLICT (seller_id, day) DO UPDATE SET scans = seller_qr_scans.scans + 1`,
    [code],
  );
}

export interface QrScans {
  since: string;                             // desde qué día se cuenta para esta cuenta
  days: { day: string; scans: number }[];    // en orden, entre 60 días y un año; el último es hoy
}

export async function getQrScans(sellerId: number): Promise<QrScans> {
    // Una cuenta creada después de la migración se cuenta desde que existe.
  const since = (await pool.query<{ since: string }>(
      `SELECT to_char(GREATEST(
                COALESCE((SELECT (value #>> '{}')::date FROM settings WHERE key = 'qr_scans_since'), ${HOY}),
                (created_at AT TIME ZONE 'America/Argentina/Buenos_Aires')::date), 'YYYY-MM-DD') AS since
         FROM sellers WHERE id = $1`, [sellerId])).rows[0].since;
  const days = await pool.query<{ day: string; scans: number }>(
      `SELECT to_char(d, 'YYYY-MM-DD') AS day, COALESCE(q.scans, 0)::int AS scans
         FROM generate_series(LEAST(${HOY} - ${MIN_DIAS - 1}, GREATEST($2::date, ${HOY} - ${MAX_DIAS - 1}))::timestamp, ${HOY}::timestamp, INTERVAL '1 day') d
         LEFT JOIN seller_qr_scans q ON q.seller_id = $1 AND q.day = d::date
        ORDER BY d`, [sellerId, since]);
  return { since, days: days.rows };
}
