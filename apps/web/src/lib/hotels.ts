// Hoteles de retiro. Ya no son una lista fija: los edita el admin (sección Hoteles del panel) y la web los
// pide al servidor (GET /api/hotels). Acá vive la copia en memoria que usan el selector y el cálculo de la zona.
import { useSyncExternalStore } from 'react';
import { api } from './api';

export interface Hotel {
  name: string;
  address: string;
}

export interface HotelNeighborhood {
  label: string;
  hotels: Hotel[];
}

export interface HotelRecord extends Hotel {
  zone: string;
  active: boolean;
}

// Orden de los botones del selector (son las zonas que acepta el servidor).
export const HOTEL_ZONES = ['San Telmo', 'Puerto Madero', 'Palermo', 'Retiro', 'Recoleta', 'Centro'] as const;

export interface HotelsSnapshot {
  loaded: boolean;
  records: HotelRecord[]; // todos, incluso desactivados (para conocer la zona de un hotel viejo)
  byNeighborhood: HotelNeighborhood[]; // solo activos, para ofrecer
  all: Array<Hotel & { neighborhood: string }>; // solo activos
}

const VACIO: HotelsSnapshot = { loaded: false, records: [], byNeighborhood: [], all: [] };
let snapshot: HotelsSnapshot = VACIO;
const oyentes = new Set<() => void>();

const porNombre = (a: Hotel, b: Hotel) => a.name.localeCompare(b.name, 'es', { sensitivity: 'base' });

export function buildSnapshot(records: HotelRecord[]): HotelsSnapshot {
  const activos = records.filter((h) => h.active);
  const byNeighborhood = HOTEL_ZONES.map((label) => ({
    label: label as string,
    hotels: activos.filter((h) => h.zone === label).map(({ name, address }) => ({ name, address })).sort(porNombre),
  })).filter((n) => n.hotels.length > 0);
  return {
    loaded: true,
    records,
    byNeighborhood,
    all: byNeighborhood.flatMap((n) => n.hotels.map((h) => ({ ...h, neighborhood: n.label }))),
  };
}

export function setHotels(records: HotelRecord[]): void {
  snapshot = buildSnapshot(records);
  oyentes.forEach((f) => f());
}

let enCurso: Promise<void> | null = null;
/** Pide la lista al servidor (una vez; si falla, el próximo uso reintenta). */
export function loadHotels(force = false): Promise<void> {
  if (snapshot.loaded && !force) return Promise.resolve();
  enCurso ??= api.hotels()
    .then((rows) => setHotels(rows))
    .catch(() => { /* sin conexión: el selector queda vacío y se reintenta al volver a usarlo */ })
    .finally(() => { enCurso = null; });
  return enCurso;
}

/** La lista de hoteles; la pide al servidor la primera vez que alguien la usa. */
export function useHotels(): HotelsSnapshot {
  const s = useSyncExternalStore(
    (f) => { oyentes.add(f); return () => { oyentes.delete(f); }; },
    () => snapshot,
  );
  if (!s.loaded) void loadHotels();
  return s;
}

// Zona de traslado: algunas casas cobran distinto según si el hotel está en
// Palermo o en el resto de las zonas (Centro, Recoleta, Puerto Madero, San
// Telmo, Retiro) -- ver ProductOption.transfer_price_usd_palermo. El string
// de hotel viaja como "Nombre – Dirección" (ver HotelPicker.selectHotel).
export type TransferZone = 'centro' | 'palermo';

const normalizar = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();

/** Los componentes que la usan llaman antes a useHotels(), así se vuelven a dibujar cuando llega la lista. */
export function zoneForHotel(hotelLabel: string | null | undefined): TransferZone {
  if (!hotelLabel) return 'centro';
  const q = normalizar(hotelLabel);
  const hotel = snapshot.records.find((h) => normalizar(`${h.name} – ${h.address}`) === q);
  return hotel?.zone === 'Palermo' ? 'palermo' : 'centro';
}
