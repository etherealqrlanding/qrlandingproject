import { Router } from 'express';
import { z } from 'zod';
import { createHotel, updateHotel, setHotelActive, deleteHotel, getHotel, listHotels, countHotelUses } from '../../repos/hotels.js';
import { reloadHotels } from '../../services/hotels.js';
import { hotelInputSchema } from '../../services/hotelsLogic.js';

// Hoteles de retiro del traslado. Operador solo consulta (adminRoleLogic: no está en la lista de lo permitido).
export const adminHotelsRouter = Router();

const idParam = z.coerce.number().int().positive();
const DUPLICADO = 'Ya hay un hotel con ese nombre y esa dirección.';
const esDuplicado = (err: unknown) => (err as { code?: string }).code === '23505';

adminHotelsRouter.get('/', async (_req, res, next) => {
  try { res.json({ data: await listHotels() }); } catch (err) { next(err); }
});

adminHotelsRouter.post('/', async (req, res, next) => {
  try {
    const parsed = hotelInputSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
    const row = await createHotel(parsed.data);
    await reloadHotels();
    res.status(201).json({ data: row });
  } catch (err) {
    if (esDuplicado(err)) return res.status(409).json({ error: DUPLICADO });
    next(err);
  }
});

adminHotelsRouter.put('/:id', async (req, res, next) => {
  try {
    const id = idParam.safeParse(req.params.id);
    if (!id.success) return res.status(400).json({ error: 'Hotel inválido.' });
    const parsed = hotelInputSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
    const row = await updateHotel(id.data, parsed.data);
    if (!row) return res.status(404).json({ error: 'No encontramos ese hotel.' });
    await reloadHotels();
    res.json({ data: row });
  } catch (err) {
    if (esDuplicado(err)) return res.status(409).json({ error: DUPLICADO });
    next(err);
  }
});

adminHotelsRouter.post('/:id/active', async (req, res, next) => {
  try {
    const id = idParam.safeParse(req.params.id);
    const body = z.object({ active: z.boolean() }).safeParse(req.body);
    if (!id.success || !body.success) return res.status(400).json({ error: 'Pedido inválido.' });
    const row = await setHotelActive(id.data, body.data.active);
    if (!row) return res.status(404).json({ error: 'No encontramos ese hotel.' });
    await reloadHotels();
    res.json({ data: row });
  } catch (err) { next(err); }
});

// Eliminar de verdad: solo si ninguna reserva lo guardó (esas conservan su zona y su tarifa mientras el hotel exista).
// Si alguna lo usa, se desactiva: deja de ofrecerse y no se pierde nada.
adminHotelsRouter.delete('/:id', async (req, res, next) => {
  try {
    const id = idParam.safeParse(req.params.id);
    if (!id.success) return res.status(400).json({ error: 'Hotel inválido.' });
    const hotel = await getHotel(id.data);
    if (!hotel) return res.status(404).json({ error: 'No encontramos ese hotel.' });
    const usos = await countHotelUses(hotel);
    if (usos > 0) {
      return res.status(409).json({
        error: `No se puede eliminar: ${usos === 1 ? 'una reserva lo tiene' : `${usos} reservas lo tienen`} guardado. Desactivalo y deja de ofrecerse sin perder esas reservas.`,
        code: 'HOTEL_IN_USE',
      });
    }
    await deleteHotel(id.data);
    await reloadHotels();
    res.json({ ok: true });
  } catch (err) { next(err); }
});
