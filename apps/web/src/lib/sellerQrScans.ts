// Números y textos de la tarjeta "Escaneos de tu QR" del Resumen. Lógica pura (sin React), con tests.
export interface QrScans {
  since: string;
  days: { day: string; scans: number }[]; // en orden y sin huecos; el último es hoy
}

export const SCAN_PERIODS = [
  { days: 1, label: 'Hoy' },
  { days: 7, label: '7 días' },
  { days: 15, label: '15 días' },
  { days: 30, label: '30 días' },
] as const;

/** Hasta esta cantidad de días hay una barra por día; con más, una por semana (si no, en el celular no se distinguen). */
const MAX_BARRAS_DIARIAS = 62;

export interface ScanBar {
  from: string;
  to: string;
  scans: number;
  /** Falso en los días anteriores a que se empezara a contar: no son "cero escaneos", no hay dato. */
  counted: boolean;
}

export interface ScanPeriod {
  from: string;
  to: string;
  length: number;
  total: number;
  bars: ScanBar[];
  comparison: string | null;
  /** "25/12/2026" si el período empieza antes de que se contara. */
  countedFrom: string | null;
}

export const escaneos = (n: number): string => `${n} ${n === 1 ? 'escaneo' : 'escaneos'}`;

const dm = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
/** "18/12" · "18/12 al 20/12". */
export const rangeLabel = (from: string, to: string): string => (from === to ? dm(from) : `${dm(from)} al ${dm(to)}`);

/** Los últimos `n` días, con hoy incluido. */
export function lastDays({ days }: QrScans, n: number): { from: string; to: string } {
  return { from: days[Math.max(0, days.length - n)].day, to: days[days.length - 1].day };
}

/** Primer día que se puede elegir en el calendario: antes de contar no hay nada para ver. */
export function firstPickable({ since, days }: QrScans): string {
  return since > days[0].day ? since : days[0].day;
}

/**
 * Total de un período (un día, un rango o los últimos N) y comparación con el anterior de igual largo. Solo compara si
 * el anterior se contó entero. Si bajó, el texto es neutro (cuántos fueron), nunca una caída: hoy todavía no terminó.
 */
export function scanPeriod({ since, days }: QrScans, from: string, to: string): ScanPeriod {
  const inicio = days.findIndex((d) => d.day >= from);
  const actual = days.filter((d) => d.day >= from && d.day <= to);
  const n = actual.length;
  const anterior = inicio >= n ? days.slice(inicio - n, inicio) : [];
  const suma = (ds: QrScans['days']) => ds.reduce((t, d) => t + d.scans, 0);
  const total = suma(actual);
  const previo = suma(anterior);
  let comparison: string | null = null;
  if (n > 0 && anterior.length === n && anterior[0].day >= since && total + previo > 0) {
    const cual = n > 1 ? `los ${n} días anteriores` : to === days[days.length - 1].day ? 'ayer' : 'el día anterior';
    if (total > previo) comparison = `${total - previo} más que ${cual}`;
    else if (total === previo) comparison = `Igual que ${cual}`;
    else comparison = `${cual.charAt(0).toUpperCase()}${cual.slice(1)}: ${escaneos(previo)}`;
  }
  // Las semanas se arman desde el final, para que la última esté completa; la primera puede quedar corta.
  const paso = n > MAX_BARRAS_DIARIAS ? 7 : 1;
  const bars: ScanBar[] = [];
  for (let fin = n; fin > 0; fin -= paso) {
    const tramo = actual.slice(Math.max(0, fin - paso), fin);
    const ultimo = tramo[tramo.length - 1].day;
    bars.unshift({ from: tramo[0].day, to: ultimo, scans: suma(tramo), counted: ultimo >= since });
  }
  return {
    from, to, length: n, total, bars, comparison,
    countedFrom: n > 0 && actual[0].day < since ? since.split('-').reverse().join('/') : null,
  };
}
