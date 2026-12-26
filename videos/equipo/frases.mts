// Texto de la voz del video 5 («x» = explicación de la tarjeta). Solo para cuentas con «Mi equipo» habilitado.
import { SALUDOS } from '../lib/saludos.mts';
export const FRASES: Record<string, string> = {
  '0': `${SALUDOS.equipo} Te muestro cómo sumar a tu equipo y usar el PIN en las ventas.`,
  '1': 'En Mi Equipo cargás a la gente que vende bajo tu mismo código, por ejemplo, conserjes.',
  '1x': 'Las personas de tu equipo no tienen usuario: firman cada venta con su PIN. Es solo para tu control: no cambia tu incentivo, y cobrás vos. Y si alguien reclama una venta online sin recomendador, la aprobás con tu PIN de administrador.',
  '2': 'Arriba ves al administrador de la cuenta.',
  '2x': 'Su PIN es el que se pide para sumar, desactivar o eliminar gente. Te lo damos nosotros, y podés cambiarlo con Editar.',
  '3': 'Para sumar a alguien, tocá Agregar persona. Cargá su nombre, un PIN y su teléfono.',
  '3x': 'El PIN tiene de cuatro a seis dígitos. El teléfono lleva código de país, y tiene que tener WhatsApp. El email es opcional, pero sirve para que la persona resetee su PIN sola.',
  '4': 'Para guardar, ingresá tu PIN de administrador.',
  '4b': '¡Listo! Ya puede cargar ventas a nombre de tu cuenta.',
  '5': 'En su fila ves cuántas ventas cerró, y podés editarla, desactivarla o eliminarla.',
  '5x': 'Desactivar y eliminar piden tu PIN de administrador. Y cada persona puede cambiar su propio PIN ingresándolo.',
  '6': 'Cuando cargás una reserva, indicás quién de tu equipo la cerró.',
  '6x': 'Es opcional: si la venta es de la casa, lo dejás en blanco. Si elegís a alguien, le pide su PIN. No es una contraseña: solo confirma que fue esa persona.',
  '7': 'Así de simple: tu equipo firma cada venta con su PIN, y vos tenés todo bajo control.',
};
export const AJUSTES: Record<string, { stability?: number; style?: number; seed?: number }> = {
  '0': { stability: 0.38, style: 0.5, seed: 2 },
};
