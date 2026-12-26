// Textos y comparación del Resumen y de "Mi cuenta" del recomendador. Lógica pura (sin React), con tests.
import { ars } from './formato';

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

/** "2026-12" → "diciembre". */
export function monthName(ym: string): string {
  return MESES[Number(ym.slice(5, 7)) - 1] ?? '';
}

export interface GainComparison {
  /** Solo si ya lo superó: "23% más que noviembre". */
  badge: string | null;
  text: string;
  /** Avance hacia lo ganado el mes anterior, 0 a 100. */
  progress: number;
}

/**
 * Comparación con el mes anterior. Si todavía no lo superó, el texto es neutro (cuánto falta), nunca una caída:
 * se compara un mes en curso contra uno completo. Sin ganancia el mes anterior no hay comparación.
 */
export function compareGain(current: number, previous: number, previousMonth: string): GainComparison | null {
  if (previous <= 0) return null;
  const mes = monthName(previousMonth);
  if (current < previous) {
    return { badge: null, text: `Te faltan ${ars(previous - current)} para igualar ${mes}`, progress: Math.max(0, Math.round((current / previous) * 100)) };
  }
  if (current === previous) return { badge: null, text: `Igualaste ${mes} (${ars(previous)})`, progress: 100 };
  const pct = Math.round(((current - previous) / previous) * 100);
  return { badge: pct > 0 ? `${pct}% más que ${mes}` : null, text: `Ya superaste ${mes} (${ars(previous)})`, progress: 100 };
}

/** ¿Mostrar lo de efectivo? Una cuenta solo digital no lo ve, salvo que todavía tenga algo suyo de efectivo. */
export function showsCash(isPermanent: boolean, amount: number): boolean {
  return isPermanent || amount > 0;
}

const dm = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

export const reservas = (n: number): string => `${n} ${n === 1 ? 'reserva' : 'reservas'}`;

/** "3 reservas del 01/12 al 14/12" · "1 reserva del 14/12". */
export function reservationsRange(n: number, from: string | null, to: string | null): string {
  if (!from || !to) return reservas(n);
  return from === to ? `${reservas(n)} del ${dm(from)}` : `${reservas(n)} del ${dm(from)} al ${dm(to)}`;
}
