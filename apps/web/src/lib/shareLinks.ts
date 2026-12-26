import { REF_PARAM, VIA_PARAM } from './referral';

/** Link corto que el recomendador le pasa al cliente: tangoqr.net/foco.toro (lleva a la portada ya con su alias). */
export function buildAliasUrl(alias: string): string {
  return new URL(`/${alias}`, window.location.origin).toString();
}

export function buildShareUrl(path: string, refCode: string | null): string {
  const url = new URL(path, window.location.origin);
  if (refCode) {
    url.searchParams.set(REF_PARAM, refCode);
    // La portada con el código es justo lo que lleva el QR: la marca evita que un link compartido cuente como escaneo.
    if (path === '/') url.searchParams.set(VIA_PARAM, 'link');
  }
  return url.toString();
}
