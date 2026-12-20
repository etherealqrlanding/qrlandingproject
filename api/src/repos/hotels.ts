import { pool } from '../db.js';
import { hotelLabel, type HotelInput } from '../services/hotelsLogic.js';

export interface HotelRow { id: number; name: string; address: string; zone: string; active: boolean }

export async function listHotels(): Promise<HotelRow[]> {
  const { rows } = await pool.query<HotelRow>(
    `SELECT id, name, address, zone, active FROM hotels ORDER BY lower(name), lower(address)`,
  );
  return rows;
}

const COLS = 'id, name, address, zone, active';

export async function createHotel(input: HotelInput): Promise<HotelRow> {
  const { rows } = await pool.query<HotelRow>(
    `INSERT INTO hotels (name, address, zone, active) VALUES ($1, $2, $3, $4) RETURNING ${COLS}`,
    [input.name, input.address, input.zone, input.active ?? true],
  );
  return rows[0];
}

export async function updateHotel(id: number, input: HotelInput): Promise<HotelRow | null> {
  const { rows } = await pool.query<HotelRow>(
    `UPDATE hotels SET name = $2, address = $3, zone = $4, active = COALESCE($5, active), updated_at = NOW()
      WHERE id = $1 RETURNING ${COLS}`,
    [id, input.name, input.address, input.zone, input.active ?? null],
  );
  return rows[0] ?? null;
}

export async function setHotelActive(id: number, active: boolean): Promise<HotelRow | null> {
  const { rows } = await pool.query<HotelRow>(
    `UPDATE hotels SET active = $2, updated_at = NOW() WHERE id = $1 RETURNING ${COLS}`, [id, active]);
  return rows[0] ?? null;
}

/** Cuántas reservas, ampliaciones y cupos en espera tienen este hotel guardado. */
export async function countHotelUses(h: { name: string; address: string }): Promise<number> {
  const label = hotelLabel(h).toLowerCase().replace(/\s+/g, ' ').trim();
  const { rows } = await pool.query<{ n: string }>(
    `SELECT (SELECT COUNT(*) FROM order_items WHERE lower(btrim(regexp_replace(transfer_hotel, '\\s+', ' ', 'g'))) = $1)
          + (SELECT COUNT(*) FROM order_addons WHERE lower(btrim(regexp_replace(transfer_hotel, '\\s+', ' ', 'g'))) = $1)
          + (SELECT COUNT(*) FROM checkout_holds WHERE lower(btrim(regexp_replace(payload->'item'->>'transfer_hotel', '\\s+', ' ', 'g'))) = $1)
          AS n`, [label]);
  return Number(rows[0].n);
}

export async function deleteHotel(id: number): Promise<HotelRow | null> {
  const { rows } = await pool.query<HotelRow>(`DELETE FROM hotels WHERE id = $1 RETURNING ${COLS}`, [id]);
  return rows[0] ?? null;
}

export async function getHotel(id: number): Promise<HotelRow | null> {
  const { rows } = await pool.query<HotelRow>(`SELECT ${COLS} FROM hotels WHERE id = $1`, [id]);
  return rows[0] ?? null;
}
