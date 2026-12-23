// Texto de la voz del video 4 («x» = explicación de la tarjeta). Solo para cuentas con tarjeta/PIX habilitados.
import { SALUDOS } from '../lib/saludos.mts';
export const FRASES: Record<string, string> = {
  '0': `${SALUDOS.tarjeta} Te muestro cómo cargar una reserva con tarjeta o PIX, para que el pasajero pague online.`,
  '1': 'Empezá como siempre: en Nueva Reserva, elegí la casa y el servicio.',
  '2': 'Completá los datos del pasajero, la fecha y cuántos son.',
  '3': 'Ahora, la forma de pago. Elegí Tarjeta, o PIX.',
  '3x': 'La tarjeta se cobra en pesos, al tipo de cambio del día. PIX se paga en reales. Y si tu cuenta solo tiene pago online, este aviso te recuerda que el efectivo requiere autorización especial.',
  '4': 'Tocá Enviar link. Al pasajero le llega por email el link de pago.',
  '4x': 'La reserva queda pendiente hasta que pague. El link vence a las tres horas, igual que el lugar reservado. Si el pasajero no lo recibió, que nos escriba por WhatsApp.',
  '5': 'En Órdenes la ves como pendiente.',
  '5x': 'Tu ganancia figura como estimada. Cuando el pasajero paga, la reserva pasa a pagada, y después te liquidamos tu incentivo.',
  '6': 'Y ojo: los cambios o cancelaciones de una reserva online los gestiona el administrador.',
  '7': 'Así de simple: el pasajero paga online, y vos seguís todo desde Órdenes.',
};
export const AJUSTES: Record<string, { stability?: number; style?: number; seed?: number }> = {
  '0': { stability: 0.38, style: 0.5, seed: 2 },
};
