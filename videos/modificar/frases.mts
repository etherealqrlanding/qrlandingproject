// Texto que dice la voz en el video «Modificá una reserva en efectivo» («x» = explicación de la tarjeta).
import { SALUDOS } from '../lib/saludos.mts';
export const FRASES: Record<string, string> = {
  '0': `${SALUDOS.modificar} Te muestro cómo modificar una reserva en efectivo: los pasajeros, el traslado o la fecha.`,
  '1': 'Entrá a Órdenes y abrí la venta que querés cambiar.',
  '2': 'Tocá Modificar.',
  '2x': 'Se puede mientras el show no haya pasado, respetando la anticipación mínima, y antes de rendir el neto. Las ventas online las gestiona el administrador.',
  '3': 'Acá elegís qué cambiar: la fecha, los pasajeros o el traslado.',
  '4': 'Por ejemplo, quitemos un pasajero.',
  '4x': 'El resumen te dice qué pasa con la plata. Si ya cobraste, le devolvés la diferencia al pasajero en efectivo. Si todavía no cobraste, solo baja lo que falta cobrar. Siempre con los precios de la reserva original.',
  '5': 'Elegí si le avisás al pasajero por email, y confirmá.',
  '6': 'Listo, la reserva quedó actualizada y el cambio figura en el historial.',
  '7': 'Ahora sumemos un pasajero. Tocá Modificar de nuevo.',
  '8': 'Al sumar, el sistema registra una ampliación pendiente de cobro.',
  '8x': 'Se cobra aparte de la reserva original: cobrás la diferencia y confirmás el cobro. Si no la cobrás en doce horas, vence y libera el lugar. Y con una ampliación pendiente no se puede volver a modificar.',
  '9': 'La ampliación queda en la venta, con su botón para confirmar el cobro cuando recibas el dinero.',
  '10': 'Así de simple. Modificá cuando lo necesites, y la reserva siempre queda al día.',
};
export const AJUSTES: Record<string, { stability?: number; style?: number; seed?: number }> = {
  '0': { stability: 0.38, style: 0.5, seed: 2 },
};
