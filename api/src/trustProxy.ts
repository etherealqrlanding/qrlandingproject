import { isIP } from 'node:net';

// Qué saltos de X-Forwarded-For se consideran proxies propios (de Render) y no el cliente.
//
// Render agrega su IP INTERNA (10.x) al final de X-Forwarded-For. Con `trust proxy = 1`
// Express tomaba ese último salto como IP del cliente: en los logs de prod del 2026-12-07
// todos los pedidos venían de un puñado de 10.x compartidos por clientes distintos, así que
// los límites anti-abuso (30 compras / 8 "olvidé mi contraseña" cada 15 min por IP) se
// repartían entre todos los turistas y uno legítimo podía recibir "Demasiadas solicitudes".
//
// Confiando en las redes privadas, req.ip es la primera IP pública desde la derecha: la que
// vio el borde de Render. Lo que mande el cliente en el header queda a la izquierda, así que
// no puede falsificarla para saltarse los límites. Probado en tests/trustProxy.test.ts.
export const TRUST_PROXY = 'loopback, linklocal, uniquelocal';

// Delante de Render está Cloudflare: con lo anterior req.ip pasó a ser el borde de Cloudflare
// (verificado en develop el 2026-12-07: 198.41.230.78, rango de Cloudflare), compartido por todos
// los clientes que entran por el mismo nodo. Cloudflare manda la IP real del cliente en
// CF-Connecting-IP y lo SOBRESCRIBE siempre, así que el cliente no lo puede falsificar. Es la
// clave de los límites anti-abuso; sin ese header (local, tests) se usa req.ip.
export function clientIp(headers: Record<string, string | string[] | undefined>, fallback: string | undefined): string {
  const raw = headers['cf-connecting-ip'];
  const cf = (Array.isArray(raw) ? raw[0] : raw)?.trim();
  if (cf && isIP(cf)) return cf;
  return fallback ?? '';
}
