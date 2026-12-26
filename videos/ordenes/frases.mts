// Texto de la voz del video 3 («x» = explicación de la tarjeta).
import { SALUDOS } from '../lib/saludos.mts';
export const FRASES: Record<string, string> = {
  '0': `${SALUDOS.ordenes} Te muestro cómo seguir tus ventas y tus liquidaciones.`,
  '1': 'En Órdenes ves todas las ventas hechas con tu alias.',
  '1x': 'Cada venta tiene un estado. Pendiente: todavía no la cobraste. Cobrada: ya cobraste, pero falta rendir el neto. Rendida: ya está todo saldado. Y Pagada es una venta online que ya se cobró.',
  '2': 'Podés filtrar por estado, o por fechas.',
  '3': 'Mirá la columna Liquidado.',
  '3x': 'La tilde verde indica que esa venta ya está saldada. Y Pendiente significa que todavía falta: rendir el neto, si fue en efectivo, o recibir tu incentivo, si fue online.',
  '4': 'Tocá una venta para ver el detalle.',
  '4x': 'Ahí está el pasajero, la reserva, y el neto a rendir. En efectivo, tu ganancia es lo que cobrás, menos ese neto.',
  '5': 'En Mi cuenta ves lo que tenés a cobrar, lo que ya cobraste, y el historial de liquidaciones.',
  '5b': 'Tocá un movimiento para ver qué reservas incluye. Y con Ver la orden, vas directo a esa venta.',
  '5x': 'En las ventas online, nosotros cobramos y te liquidamos tu incentivo. Cada liquidación te llega por mail, y como aviso en el portal.',
  '6': 'Así seguís tus ventas y tus cobros, siempre al día.',
};
export const AJUSTES: Record<string, { stability?: number; style?: number; seed?: number }> = {
  '0': { stability: 0.38, style: 0.5, seed: 2 },
};
