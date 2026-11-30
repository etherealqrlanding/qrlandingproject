// Zona del traslado: la decide el HOTEL, no el navegador. Antes el servidor creía la zona que le
// mandaban y se podía pagar tarifa Centro con un hotel de Palermo.
import { HOTELS } from './hotelsList.js';

export type TransferZone = 'centro' | 'palermo';

const normalizar = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();
const ZONAS = new Map(HOTELS.map(([label, zona]) => [normalizar(label), zona]));

/** Zona del hotel si está en la lista; null si no está (o no se eligió). */
export function zoneOfHotel(hotel: string | null | undefined): TransferZone | null {
  return hotel ? ZONAS.get(normalizar(hotel)) ?? null : null;
}

export const UNLISTED_HOTEL_MESSAGE = 'Elegí un hotel de la lista de puntos de retiro.';

/**
 * Cuánto cambiaría el traslado de una reserva al pasarla a otro hotel, según los precios actuales
 * del servicio. 0 si no cambia de zona o el servicio no cobra distinto. Un hotel viejo que no está
 * en la lista se toma como Centro, que es la tarifa con la que se cobró.
 */
export function zoneChangeDifference(input: {
  transferMode: 'none' | 'optional' | 'included';
  basePriceUsd: number;
  palermoPriceUsd: number | null;
  oldHotel: string | null;
  newHotel: string;
  paxWithTransfer: number; // adultos+menores con traslado más infantes
}): number {
  if (input.transferMode !== 'optional' || input.palermoPriceUsd == null) return 0;
  const price = (zona: TransferZone) => (zona === 'palermo' ? input.palermoPriceUsd! : input.basePriceUsd);
  const diff = price(zoneOfHotel(input.newHotel) ?? 'centro') - price(zoneOfHotel(input.oldHotel) ?? 'centro');
  return Math.round(diff * input.paxWithTransfer * 100) / 100;
}
