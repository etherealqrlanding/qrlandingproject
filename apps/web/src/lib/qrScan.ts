// ¿Esta visita viene de escanear el QR del recomendador? Lógica pura, con tests.
//
// El QR (también el ya impreso) lleva a la portada con el CÓDIGO y nada más: `/?ref=CODIGO` (sellerQrLogic.ts). Los
// links que se comparten llevan el alias, van a otra página o traen la marca `via`, así que no se confunden.
import { REF_PARAM, asAlias, isValidRef } from './referral';

/** El mismo celular cuenta una sola vez cada 30 minutos: volver a abrir la página no infla el número. */
const REPETIDO_MS = 30 * 60_000;

/** Código del recomendador si la dirección es exactamente la que lleva un QR; si no, null. */
export function qrCodeFromUrl(pathname: string, params: URLSearchParams): string | null {
  if (pathname !== '/' || [...params.keys()].length !== 1) return null;
  const code = params.get(REF_PARAM);
  return code && isValidRef(code) && !asAlias(code) ? code : null;
}

/** ¿Cuenta este escaneo? Lo anota en el celular para no repetirlo. Sin almacenamiento disponible, cuenta. */
export function countsAsNewScan(code: string, storage: Pick<Storage, 'getItem' | 'setItem'> | null, now: number): boolean {
  const key = `tq_qr_scan:${code}`;
  try {
    const hace = now - Number(storage?.getItem(key) ?? 0);
    if (hace >= 0 && hace < REPETIDO_MS) return false;
    storage?.setItem(key, String(now));
  } catch { /* modo privado o almacenamiento lleno */ }
  return true;
}
