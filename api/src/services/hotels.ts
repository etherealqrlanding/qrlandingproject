// Carga la lista de hoteles de la base en la memoria del servidor (transferZoneLogic la consulta sin esperar a la base:
// el precio del traslado se decide dentro de funciones síncronas). Se recarga al arrancar, cada minuto y cada vez que
// el admin cambia algo.
import { listHotels } from '../repos/hotels.js';
import { setHotelRegistry } from './transferZoneLogic.js';
import { hotelLabel, tariffZone } from './hotelsLogic.js';

export async function reloadHotels(): Promise<void> {
  const rows = await listHotels();
  setHotelRegistry(rows.map((h) => ({ label: hotelLabel(h), zone: tariffZone(h.zone), active: h.active })));
}

export function startHotelsRefreshJob(): void {
  const run = () => reloadHotels().catch((err) => console.error('[hoteles] no se pudo cargar la lista:', (err as Error).message));
  void run();
  setInterval(run, 60_000).unref();
}
