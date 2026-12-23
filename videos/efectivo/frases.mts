// Texto que dice la voz en el video 1, una frase por paso (la «x» es la explicación de la tarjeta).
import { SALUDOS } from '../lib/saludos.mts';
export const FRASES: Record<string, string> = {
  '0': `${SALUDOS.efectivo} Te muestro cómo cargar una reserva en efectivo y confirmar el cobro.`,
  '1': 'Para empezar, entrá a Nueva Reserva, en el menú de la izquierda.',
  '2': 'Elegí la casa a la que va tu pasajero.',
  '3': 'Después, el servicio. Tocá Reservar esta opción.',
  '4': 'Ahora completá los datos del pasajero.',
  '4x': 'Los campos con asterisco son obligatorios. El email se escribe dos veces, sin pegar, para evitar errores. El teléfono es opcional.',
  '5': 'Elegí la fecha del show.',
  '5x': 'Solo ves fechas disponibles: en amarillo quedan pocos lugares, en rojo no hay cupo. Para el mismo día hay un horario límite.',
  '6': 'Indicá cuántos pasajeros son.',
  '6x': 'Hace falta al menos un adulto. Los infantes no pagan entrada ni ocupan lugar. Con traslado, elegí el hotel de retiro.',
  '7': 'Elegí Pago al recomendador: así el pasajero te paga en efectivo.',
  '7x': 'Queda pendiente hasta que confirmes el cobro. Tarjeta y PIX aparecen solo si tu cuenta los tiene habilitados.',
  '8': 'Revisá todo, sobre todo el email, y tocá Confirmar reserva.',
  '9': 'Listo, la reserva quedó registrada.',
  '9x': 'Al pasajero le llega un email avisando que falta el pago, sin importes: el monto lo definís vos.',
  '10': 'Ahora figura como pendiente.',
  '10x': 'Tenés doce horas para cobrarla. Tres horas antes de vencer te llega un aviso. Si no la cobrás, caduca y se libera el lugar.',
  '11': 'Cuando el pasajero te pague, abrí la venta y tocá Confirmar cobro en efectivo.',
  '11x': 'El neto a rendir es lo que le rendís a Tango QR. Tu ganancia es lo que cobrás, menos ese neto.',
  '12': 'Indicá en qué moneda cobraste, pesos o dólares, y confirmá.',
  '13': '¡Listo! La reserva pasa a cobrada, y el pasajero recibe su entrada por email.',
  '14': 'Así de simple. Si tenés dudas, escribinos desde Ayuda.',
};

/** Ajustes de voz por frase. El saludo lleva más expresión (menos estabilidad, más estilo) para sonar cálido y dinámico.
 *  `seed` fija la toma: con el mismo texto y la misma semilla sale siempre igual. */
export const AJUSTES: Record<string, { stability?: number; style?: number; seed?: number }> = {
  '0': { stability: 0.38, style: 0.5, seed: Number(process.env.TOMA_HOLA ?? 2) },
};
