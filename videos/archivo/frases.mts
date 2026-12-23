// Texto que dice la voz en el video «Tu Archivo» («x» = explicación de la tarjeta).
import { SALUDOS } from '../lib/saludos.mts';
export const FRASES: Record<string, string> = {
  '0': `${SALUDOS.archivo} Te muestro para qué sirve el Archivo, y cómo recuperar una orden.`,
  '1': 'El Archivo guarda tus órdenes terminadas: las canceladas, las vencidas, las reintegradas y las rendidas. Nada se borra.',
  '1x': 'Las canceladas, vencidas o reintegradas pasan solas al Archivo después de unos días. También podés archivarlas vos, desde Órdenes.',
  '2': 'Arriba filtrás por tipo de orden, y también por fechas.',
  '3': 'Tocá una orden para ver su detalle. Si la archivaste por error, tocá Restaurar a Órdenes, y vuelve a tu lista.',
  '4': 'Y con el botón CSV, descargás todo tu archivo, para llevar tu propio registro.',
  '5': 'Así de simple: tu historial siempre a mano, y sin perder nada.',
};
export const AJUSTES: Record<string, { stability?: number; style?: number; seed?: number }> = {};
