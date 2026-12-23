// Texto que dice la voz en el video «¿Qué es Tango QR?» («x» = explicación de la tarjeta).
import { SALUDOS } from '../lib/saludos.mts';
export const FRASES: Record<string, string> = {
  '0': `${SALUDOS.queEs} Te cuento en un minuto qué es Tango QR y qué vas a encontrar en tu portal.`,
  '1': 'Tango QR es la plataforma para vender shows y cenas de tango en Buenos Aires. Vos recomendás, tus pasajeros reservan, y ganás una comisión por cada venta.',
  '1x': 'Es muy simple: compartís tu QR o tu alias, el pasajero elige su show y reserva, y la venta queda a tu nombre.',
  '2': 'En el Catálogo ves todas las casas de tango y sus servicios, con lo que ganás por cada uno.',
  '3': 'Con Nueva Reserva, cargás vos mismo una reserva para un pasajero.',
  '4': 'En Órdenes seguís todas tus ventas, y en qué estado está cada una.',
  '5': 'En Liquidaciones ves lo que ganaste, y lo que ya te liquidamos.',
  '6': 'En Notificaciones te enterás de cada novedad de tus ventas, y también te pueden llegar al celular.',
  '7': 'Y cuando tengas una duda, la Guía tiene un video por cada tarea, y en Ayuda están las respuestas a las preguntas más comunes.',
  '8': 'Eso es Tango QR: vos recomendás, nosotros nos ocupamos del resto.',
};
/** Sin ajustes especiales: con los expresivos el saludo salía poco claro; con los estables de siempre se entiende bien. */
export const AJUSTES: Record<string, { stability?: number; style?: number; seed?: number }> = {};
