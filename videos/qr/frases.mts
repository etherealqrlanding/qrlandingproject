// Texto que dice la voz en el video 2 («x» = explicación de la tarjeta). El spoken «Tango QR punto net» va en letras.
import { SALUDOS } from '../lib/saludos.mts';
export const FRASES: Record<string, string> = {
  '0': `${SALUDOS.qr} Te muestro cómo compartir tu QR y tu alias, para que cada reserva quede a tu nombre.`,
  '1': 'Empecemos por tu alias. Lo ves arriba, en tu Resumen.',
  '1x': 'Es tu nombre corto: dos palabras con un punto. Se lo decís al cliente, o lo escribe después de Tango QR punto net. Si algún día cambia, el anterior sigue funcionando.',
  '2': 'Más abajo, en tu perfil de recomendador, está tu link de referido. Tocá Compartir.',
  '2x': 'Podés mandarlo por WhatsApp o copiarlo. Quien lo abra queda asociado a vos, y se recuerda por treinta días en su navegador.',
  '3': 'Y si querés mostrar todas las casas, tenés el link del catálogo completo.',
  '4': 'Este es tu QR. Descargalo para imprimirlo, o mostralo en pantalla.',
  '4x': 'Tu QR no cambia nunca: un flyer impreso hoy te sirve siempre. Y con Copiar link, tenés tu link a mano.',
  '4b': 'Y arriba, en Escaneos de tu QR, ves cuántas veces lo escanearon: hoy, en los últimos días, o en las fechas que elijas.',
  '5': 'Cuando tu pasajero escanea el QR o abre tu link, ve una bienvenida, y desde ahí puede reservar.',
  '5x': 'La reserva queda registrada a tu nombre, y la ves después en tus Órdenes.',
  '6': 'Así de simple: compartí tu QR o tu alias, y cada reserva que entre queda a tu nombre.',
};
/** El saludo lleva más expresión (misma toma elegida que en el video 1). */
export const AJUSTES: Record<string, { stability?: number; style?: number; seed?: number }> = {
  '0': { stability: 0.38, style: 0.5, seed: 2 },
};
