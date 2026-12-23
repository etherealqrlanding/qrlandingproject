// Texto que dice la voz en el video «Cancelá una reserva en efectivo» («x» = explicación de la tarjeta).
import { SALUDOS } from '../lib/saludos.mts';
export const FRASES: Record<string, string> = {
  '0': `${SALUDOS.cancelar} Te muestro cómo cancelar una reserva en efectivo, y qué pasa con el pasajero.`,
  '1': 'Entrá a Órdenes y abrí la venta que querés cancelar.',
  '2': 'Tocá Cancelar.',
  '2x': 'Solo podés cancelar ventas en efectivo. Las online las cancela el administrador, porque implican un reintegro. Y el botón se bloquea si el show ya pasó, si falta poco para el servicio, o si ya rendiste el neto.',
  '3': 'Si querés, escribí el motivo: le llega al pasajero por email.',
  '3x': 'Al cancelar se avisa al pasajero y al administrador, y se libera el lugar. Es una acción que no se puede deshacer.',
  '4': 'Confirmá la cancelación.',
  '5': 'La reserva pasa a cancelada.',
  '5x': 'Si ya habías cobrado, devolvele el dinero al pasajero: le llega un mail para que coordine la devolución con vos. Si no habías cobrado, no hay nada que devolver.',
  '6': 'Y ojo: una venta que ya rendiste no se puede modificar ni cancelar. Si necesitás un cambio, pedíselo al administrador.',
  '7': 'Así de simple. Cancelá solo cuando sea necesario, y avisale siempre al pasajero.',
};
export const AJUSTES: Record<string, { stability?: number; style?: number; seed?: number }> = {
  '0': { stability: 0.38, style: 0.5, seed: 2 },
};
