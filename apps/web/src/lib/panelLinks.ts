// Qué enlaces de una respuesta del asistente se pueden cliquear (lógica pura, testeada en
// panelLinks.test.ts).
//
// Lista blanca: solo pantallas del panel que existen, con parámetros y secciones conocidos, y tarjetas
// de Trello. La respuesta puede repetir texto escrito por gente (un nombre de cliente, una nota), así
// que cualquier otra dirección se muestra como texto y no lleva a ningún lado.

export type AssistantLink = { tipo: 'panel'; to: string } | { tipo: 'trello'; href: string };

const FECHA = /^\d{4}-\d{2}-\d{2}$/;
const ID = String.raw`\d{1,9}`;
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';

interface Pantalla { ruta: RegExp; params?: Record<string, RegExp>; secciones?: string[] }

const PANTALLAS: Pantalla[] = [
  { ruta: /^\/admin$/ },
  {
    ruta: /^\/admin\/orders$/,
    params: { estado: /^(pending|paid|failed|cancelled|expired|refunded)$/, recomendador: /^[A-Za-z0-9_-]{2,40}$/, desde: FECHA, hasta: FECHA },
  },
  { ruta: new RegExp(`^/admin/(orders/${UUID}|archivo)$`) },
  { ruta: /^\/admin\/(holds|hotels|admins)$/ },
  { ruta: new RegExp(`^/admin/products(/new)?$`) },
  { ruta: new RegExp(`^/admin/products/${ID}$`), params: { tab: /^(general|options|menu|availability|images|commission)$/ } },
  { ruta: /^\/admin\/products\/bulk-capacity$/, params: { fecha: FECHA }, secciones: ['cupo-por-fecha', 'horario-limite', 'horizonte-de-venta'] },
  { ruta: new RegExp(`^/admin/sellers(/new)?$`) },
  { ruta: new RegExp(`^/admin/sellers/${ID}$`), params: { tab: /^(data|qr|ordenes|orders|team)$/ } },
  { ruta: /^\/admin\/content$/, params: { tab: /^(about|terms|faq|seller-faq)$/ } },
  {
    ruta: /^\/admin\/settings$/,
    secciones: ['tipo-de-cambio', 'comision-base', 'ventanas-horarias', 'emails', 'whatsapp', 'archivo-automatico', 'modo-mantenimiento'],
  },
];

export function assistantLink(href: string): AssistantLink | null {
  if (/^https:\/\/trello\.com\/c\/[A-Za-z0-9]+(\/[^\s"'<>]*)?$/.test(href)) return { tipo: 'trello', href };
  const m = /^(\/[A-Za-z0-9/-]*)(\?[A-Za-z0-9=&_-]*)?(#[a-z-]+)?$/.exec(href);
  if (!m) return null;
  const [, ruta, query = '', hash = ''] = m;
  const pantalla = PANTALLAS.find((p) => p.ruta.test(ruta));
  if (!pantalla) return null;
  for (const [clave, valor] of new URLSearchParams(query)) {
    if (!pantalla.params || !Object.hasOwn(pantalla.params, clave) || !pantalla.params[clave].test(valor)) return null;
  }
  if (hash && !pantalla.secciones?.includes(hash.slice(1))) return null;
  return { tipo: 'panel', to: href };
}
