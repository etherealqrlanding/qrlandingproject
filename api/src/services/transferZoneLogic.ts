// Zona del traslado: la decide el HOTEL, no el navegador. Antes el servidor creía la zona que le
// mandaban y se podía pagar tarifa Centro con un hotel de Palermo.
import { HOTELS } from './hotelsList.js';

export type TransferZone = 'centro' | 'palermo';

const normalizar = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();

export interface HotelEntry { label: string; zone: TransferZone; active: boolean }

// Los hoteles los edita el admin (tabla `hotels`): el servicio hotels.ts carga la lista acá al arrancar y cada
// vez que cambia. Hasta entonces (y en los tests) rige la semilla de hotelsList.ts. Un hotel DESACTIVADO ya no se
// ofrece para reservas nuevas, pero sigue resolviendo su zona: las reservas que lo tienen no cambian de tarifa.
let registro = new Map<string, HotelEntry>();
export function setHotelRegistry(entries: ReadonlyArray<HotelEntry>): void {
  registro = new Map(entries.map((e) => [normalizar(e.label), e]));
}
setHotelRegistry(HOTELS.map(([label, zone]) => ({ label, zone, active: true })));

/** Zona del hotel si está en la lista (activo o no); null si no está (o no se eligió). */
export function zoneOfHotel(hotel: string | null | undefined): TransferZone | null {
  return hotel ? registro.get(normalizar(hotel))?.zone ?? null : null;
}

/** ¿Se puede elegir para una reserva nueva? Está en la lista y no fue desactivado. */
export function isSelectableHotel(hotel: string | null | undefined): boolean {
  return !!hotel && registro.get(normalizar(hotel))?.active === true;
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
