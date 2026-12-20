// Reglas puras de los hoteles de retiro (sin base ni config), con test en tests/hotelsLogic.test.ts.
import { z } from 'zod';

// Las zonas son los barrios que ve el cliente en los botones del selector de hotel. La TARIFA del traslado solo
// distingue Palermo del resto (transferZoneLogic.ts).
export const HOTEL_ZONES = ['San Telmo', 'Puerto Madero', 'Palermo', 'Retiro', 'Recoleta', 'Centro'] as const;
export type HotelZone = (typeof HOTEL_ZONES)[number];

const texto = (max: number, campo: string) =>
  z.string({ required_error: `Falta ${campo}.` }).transform((s) => s.replace(/\s+/g, ' ').trim())
    .pipe(z.string().min(1, `Falta ${campo}.`).max(max, `${campo[0].toUpperCase()}${campo.slice(1)} es demasiado largo.`));

export const hotelInputSchema = z.object({
  name: texto(120, 'el nombre'),
  address: texto(160, 'la dirección'),
  zone: z.enum(HOTEL_ZONES, { errorMap: () => ({ message: 'Elegí una zona de la lista.' }) }),
  active: z.boolean().optional(),
});
export type HotelInput = z.infer<typeof hotelInputSchema>;

/** El texto que viaja en la reserva ("Nombre – Dirección"). */
export const hotelLabel = (h: { name: string; address: string }) => `${h.name} – ${h.address}`;

/** Zona de la TARIFA del traslado: Palermo tiene la suya; el resto de las zonas, la general. */
export const tariffZone = (zone: string): 'centro' | 'palermo' => (zone === 'Palermo' ? 'palermo' : 'centro');
