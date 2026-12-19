// Qué puede cambiar un Operador (auditoría de permisos del 2026-12-01). La pantalla de Admins decía
// "solo lectura + estados de órdenes", pero el servidor no lo hacía cumplir: podía cambiar el dólar,
// los precios, reintegrar o borrar un recomendador. Es una lista de lo PERMITIDO: una ruta nueva
// queda cerrada para el Operador salvo que se sume acá.
const ORDEN = '/orders/[0-9a-f-]{8,40}';
const PERMITIDO: Array<[string, RegExp]> = [
  ['PATCH', new RegExp(`^${ORDEN}/status$`)],
  ['POST', new RegExp(`^${ORDEN}/collect-cash$`)],
  ['POST', new RegExp(`^${ORDEN}/sync-mp$`)],
  ['POST', new RegExp(`^${ORDEN}/archive$`)],
  ['POST', /^\/orders\/bulk-archive$/],
  ['POST', /^\/orders\/archive\/restore$/],
  // Avisos en el celular: es una preferencia personal de ese dispositivo, no un cambio del negocio.
  ['POST', /^\/push\/(subscribe|unsubscribe|test)$/],
  ['PUT', /^\/push\/preferences$/],
];

export const OPERATOR_MESSAGE = 'Tu usuario (Operador) puede consultar y cambiar estados de órdenes. Para esto pedile a un administrador.';

export function operatorMayDo(method: string, path: string): boolean {
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return true;
  const limpio = path.replace(/\/+$/, '');
  return PERMITIDO.some(([m, re]) => m === method && re.test(limpio));
}
