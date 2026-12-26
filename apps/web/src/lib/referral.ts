import Cookies from 'js-cookie';

export const REF_COOKIE = 'et_ref';
export const REF_PARAM = 'ref';
/** Marca de los links compartidos a la portada, para no contarlos como escaneos del QR (qrScan.ts). */
export const VIA_PARAM = 'via';
export const REF_TTL_DAYS = 30;

const VALID_REF = /^[A-Za-z0-9_-]{3,32}$/;

export function isValidRef(value: string): boolean {
  return VALID_REF.test(value);
}

// Alias del recomendador: dos palabras con un punto ("foco.toro"). Es lo que se dicta y va en tangoqr.net/foco.toro.
// Copia de la regla del servidor (api/src/services/sellerAliasLogic.ts): un test exige que coincidan.
const VALID_ALIAS = /^[a-z]{3,10}\.[a-z]{3,10}$/;

/** Lleva lo escrito o dictado ("Foco Toró", "foco-toro") a la forma canónica del alias. */
export function normalizeAlias(input: string): string {
  return input
    .trim()
    .toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[\s/]+/g, '.')
    .replace(/[^a-z.]/g, '')
    .replace(/\.{2,}/g, '.')
    .replace(/^\.|\.$/g, '');
}

// Extensiones de archivo: no pueden ser la segunda palabra de un alias (copia de FILE_EXTENSIONS del servidor).
const FILE_EXTENSIONS = ['css', 'js', 'mjs', 'png', 'jpg', 'jpeg', 'gif', 'svg', 'ico', 'webp', 'avif', 'json', 'html', 'htm', 'txt', 'xml', 'pdf', 'map', 'mp4', 'webm', 'woff', 'woff2', 'ttf', 'otf', 'zip', 'csv'];

export function isAlias(value: string): boolean {
  return VALID_ALIAS.test(value) && !FILE_EXTENSIONS.includes(value.split('.')[1]);
}

/**
 * Si lo que llegó (de un link, un QR o lo que tipeó la persona) es un alias, devuelve su forma canónica; si es un
 * código viejo (HOT-123) o cualquier otra cosa, null.
 */
export function asAlias(value: string): string | null {
  const alias = normalizeAlias(value);
  return isAlias(alias) ? alias : null;
}

/** Alias en el que termina la ruta (`/foco.toro`), o null si la ruta no es de un alias. */
export function aliasFromPath(pathname: string): string | null {
  const m = /^\/([^/]+)\/?$/.exec(pathname);
  return m && m[1].includes('.') ? asAlias(decodeURIComponent(m[1])) : null;
}

export function getStoredRef(): string | null {
  return Cookies.get(REF_COOKIE) ?? null;
}

export function storeRef(code: string) {
  if (!isValidRef(code)) return;
  Cookies.set(REF_COOKIE, code, {
    expires: REF_TTL_DAYS,
    sameSite: 'lax',
    secure: window.location.protocol === 'https:',
  });
}

export function clearRef() {
  Cookies.remove(REF_COOKIE);
}
