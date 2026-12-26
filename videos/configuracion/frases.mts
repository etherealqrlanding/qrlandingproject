// Texto que dice la voz en el video «Qué ves en Configuración» («x» = explicación de la tarjeta).
// Sin valores concretos (dólar, horas, días): los define el equipo y cambian.
import { SALUDOS } from '../lib/saludos.mts';
export const FRASES: Record<string, string> = {
  '0': `${SALUDOS.configuracion} Te muestro qué ves en Configuración, y por qué te conviene mirarla.`,
  '1': 'Configuración reúne los valores que define el equipo y que afectan tus reservas. Siempre están actualizados.',
  '2': 'Primero, el tipo de cambio. Es el dólar que se usa para cobrar, y para calcular tu incentivo.',
  '2x': 'Puede actualizarse solo, o fijarlo el equipo a mano. Tené en cuenta que el pasajero paga con ese valor.',
  '3': 'Después, las anticipaciones mínimas para modificar y para cancelar una reserva.',
  '3x': 'Si falta menos que ese tiempo para el servicio, ya no se puede modificar ni cancelar la reserva. Por eso, hacelo con tiempo.',
  '4': 'Más abajo, el archivado automático y el horario límite de reservas.',
  '4x': 'Pasada esa hora, ya no podés cargar reservas para el mismo día. Y las reservas cerradas pasan solas al Archivo.',
  '5': 'Y al final, el cupo por fecha. Elegí una casa y un servicio, y mirá qué días tienen pocos lugares o están completos.',
  '6': 'Dale una mirada de vez en cuando: te evita sorpresas al vender.',
};
export const AJUSTES: Record<string, { stability?: number; style?: number; seed?: number }> = {};
