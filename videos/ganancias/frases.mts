// Texto que dice la voz en el video «Cuánto ganás con cada venta» («x» = explicación de la tarjeta).
// A propósito sin números concretos: las comisiones cambian y el video no tiene que quedar viejo.
import { SALUDOS } from '../lib/saludos.mts';
export const FRASES: Record<string, string> = {
  '0': `${SALUDOS.ganancias} Te explico cuánto ganás con cada venta, y cuándo lo cobrás.`,
  '1': 'Tu Resumen te muestra tus números al día. Mirá lo que ganaste, lo que ya te liquidamos, y lo que falta.',
  '1x': 'Incentivo ganado es todo lo que sumaste con tus ventas. Ya cobrado es lo que te liquidamos. Y pendiente, lo que todavía falta liquidarte.',
  '2': 'Cuando el pasajero paga online, con tarjeta o con PIX, cobramos nosotros y te liquidamos tu comisión. En el Catálogo ves cuál es, en cada servicio.',
  '2x': 'Es un porcentaje del servicio, sin contar el traslado. Lo ves en cada tarjeta, y puede cambiar de un servicio a otro.',
  '3': 'Si tu cuenta tiene efectivo habilitado, el pasajero te paga a vos. Te quedás con tu ganancia, y nos rendís el neto.',
  '3x': 'Tu ganancia es lo que le cobrás al pasajero, menos ese neto. El monto que cobrás lo definís vos. Y lo que nos rendís figura en tu Resumen.',
  '4': 'En Liquidaciones ves cada pago que te hicimos. Y cada vez, te llega un mail y un aviso en el portal.',
  '5': 'Resumiendo: en las ventas online te liquidamos tu comisión, y en las de efectivo te quedás con tu parte. Todo lo ves acá.',
};
export const AJUSTES: Record<string, { stability?: number; style?: number; seed?: number }> = {};
