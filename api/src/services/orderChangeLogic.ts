// Reglas puras para cambiar una reserva ya creada (auditoría de congruencia del 2026-11-30).
import { todayInBuenosAires } from './bookingWindowLogic.js';

const round2 = (n: number): number => Math.round(n * 100) / 100;

export const SHOW_PASSED_MESSAGE = 'El show de esta reserva ya pasó: cualquier corrección la hace el administrador.';
export const TRANSFER_HOTEL_MESSAGE = 'Elegí el hotel donde pasamos a buscar al pasajero, o indicá que no necesita traslado.';

/**
 * true si el día del servicio ya terminó en Buenos Aires. El recomendador no puede tocar esas
 * reservas: bajarlas o cancelarlas después del show achicaba lo que tiene que rendir. El admin sí.
 * `serviceDate` llega como 'YYYY-MM-DD' o como el Date que arma `pg` para una columna DATE
 * (medianoche local), por eso se leen sus campos locales.
 */
export function showAlreadyPassed(serviceDate: string | Date, now: Date = new Date()): boolean {
  const day = serviceDate instanceof Date
    ? [serviceDate.getFullYear(), serviceDate.getMonth() + 1, serviceDate.getDate()]
        .map((n) => String(n).padStart(2, '0')).join('-')
    : serviceDate.slice(0, 10);
  return day < todayInBuenosAires(now);
}

/** Con traslado hay que saber dónde buscar al pasajero, también cuando está incluido en el precio. */
export function missingTransferHotel(transferQty: number, hotel: string | null | undefined): boolean {
  return transferQty > 0 && !hotel?.trim();
}

/**
 * Cuánto hay que devolverle al pasajero al reducir una reserva en EFECTIVO. Mientras está
 * pendiente no se cobró nada (salvo ampliaciones ya cobradas), así que la reducción primero
 * achica lo que falta cobrar. Antes se anotaba como devuelto y se le mandaba al cliente un email
 * pidiéndole que reclame plata que nunca pagó.
 */
export function cashToReturn(input: {
  status: string;
  totalUsd: number;
  paidAddonsUsd: number;
  reductionUsd: number;
  reductionArs: number;
}): { usd: number; ars: number } {
  const uncollected = input.status === 'pending' ? Math.max(0, round2(input.totalUsd - input.paidAddonsUsd)) : 0;
  const usd = Math.max(0, round2(input.reductionUsd - uncollected));
  const ars = input.reductionUsd > 0 ? Math.round(input.reductionArs * (usd / input.reductionUsd)) : 0;
  return { usd, ars };
}
