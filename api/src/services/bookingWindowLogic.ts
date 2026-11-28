// Lógica pura de la ventana de venta: horario límite del mismo día y horizonte de meses.
//
// Antes estas reglas vivían solo en el calendario público (y el horario límite también en el
// checkout). El servidor no se las aplicaba al portal del recomendador ni a la carga manual, ni
// el horizonte al checkout: una venta por API (o con el calendario abierto de antes) las salteaba.
// El recomendador ve el horario límite en su configuración como una regla que lo alcanza.
// Hora de Buenos Aires = UTC−3 fijo (Argentina no tiene horario de verano).

const BA_OFFSET_MS = 3 * 60 * 60 * 1000;

/** Fecha de hoy en Buenos Aires, 'YYYY-MM-DD'. */
export function todayInBuenosAires(now: Date = new Date()): string {
  return new Date(now.getTime() - BA_OFFSET_MS).toISOString().slice(0, 10);
}

/** true si es una reserva para HOY y ya pasó el horario límite ('HH:MM', hora de Buenos Aires). */
export function isPastSameDayCutoff(serviceDate: string, cutoff: string | null, now: Date = new Date()): boolean {
  if (!cutoff) return false;
  if (serviceDate !== todayInBuenosAires(now)) return false;
  const ba = new Date(now.getTime() - BA_OFFSET_MS);
  const currentMin = ba.getUTCHours() * 60 + ba.getUTCMinutes();
  const [h, m] = cutoff.split(':').map(Number);
  return currentMin >= h * 60 + m;
}

/** Última fecha vendible según el horizonte en meses (null = sin tope). */
export function horizonLastDate(months: number | null, now: Date = new Date()): string | null {
  if (months == null) return null;
  const d = new Date(`${todayInBuenosAires(now)}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + months);
  return d.toISOString().slice(0, 10);
}

export function isBeyondHorizon(serviceDate: string, months: number | null, now: Date = new Date()): boolean {
  const last = horizonLastDate(months, now);
  return last != null && serviceDate > last;
}

export function horizonMessage(months: number): string {
  return `Por ahora se puede reservar hasta ${months} ${months === 1 ? 'mes' : 'meses'} hacia adelante.`;
}

export function cutoffMessage(cutoff: string): string {
  return `Reservas para hoy se aceptan hasta las ${cutoff} (hora Buenos Aires)`;
}
