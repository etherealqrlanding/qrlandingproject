import { useEffect, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { api, ApiError } from '../lib/api';
import { REF_PARAM, VIA_PARAM, aliasFromPath, asAlias, isValidRef, storeRef } from '../lib/referral';
import { countsAsNewScan, qrCodeFromUrl } from '../lib/qrScan';

/** Con las cookies bloqueadas, solo nombrar localStorage tira error. */
function safeStorage(): Storage | null {
  try { return window.localStorage; } catch { return null; }
}

/**
 * Captura el recomendador que trae el link o el QR y lo guarda en la cookie (30 días). Tres formas, todas válidas:
 *   - alias en la ruta:  tangoqr.net/foco.toro         (lo nuevo: lo que el recomendador le dice al cliente)
 *   - alias en el param: tangoqr.net/shows/x?ref=foco.toro
 *   - código viejo:      tangoqr.net/?ref=HOT-123      (QR ya impresos y cookies viejas: nunca dejan de andar)
 * En la cookie siempre queda el CÓDIGO: todo el circuito de ventas sigue trabajando con él. El alias se traduce con la
 * API una sola vez. `resolving` es true mientras se traduce, para no mostrar el muro de acceso un instante.
 */
export function useRefCapture(): { freshCode: string | null; freshTick: number; resolving: boolean } {
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const [freshCode, setFreshCode] = useState<string | null>(null);
  const [freshTick, setFreshTick] = useState(0);
  const pathAlias = aliasFromPath(location.pathname);
  const paramAlias = (() => { const v = params.get(REF_PARAM); return v ? asAlias(v) : null; })();
  const [resolving, setResolving] = useState(Boolean(pathAlias || paramAlias));

  const accept = (code: string) => {
    storeRef(code);
    setFreshCode(code);
    setFreshTick((t) => t + 1); // siempre incrementa aunque el código sea el mismo
  };

  // Alias en la ruta: se traduce y se lleva a la portada (el alias nunca queda en la barra de direcciones).
  useEffect(() => {
    if (!pathAlias) return;
    let cancelled = false;
    setResolving(true);
    api.checkout.resolveRef(pathAlias)
      .then(({ code }) => { if (!cancelled) accept(code); })
      .catch((err) => {
        // Alias que no existe o recomendador inactivo: se sigue a la portada y el muro de acceso pide un código.
        if (!(err instanceof ApiError)) console.warn('[ref] no se pudo traducir el alias', err);
      })
      .finally(() => { if (!cancelled) { setResolving(false); navigate('/', { replace: true }); } });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathAlias]);

  useEffect(() => {
    const incoming = params.get(REF_PARAM);
    if (!incoming) return;
    const next = new URLSearchParams(params);
    next.delete(VIA_PARAM);
    const alias = asAlias(incoming);
    if (alias) {
      // Sin cancelar al salir del efecto: limpiar el parámetro (abajo) lo vuelve a disparar y la traducción en curso
      // tiene que terminar igual.
      api.checkout.resolveRef(alias)
        .then(({ code }) => accept(code))
        .catch(() => { /* alias inexistente: se ignora */ })
        .finally(() => setResolving(false));
      // Limpiamos el query param de la URL para no exponer el alias ni el código al compartir
      next.delete(REF_PARAM);
      setParams(next, { replace: true });
      return;
    }
    if (isValidRef(incoming)) accept(incoming);
    const scanned = qrCodeFromUrl(location.pathname, params);
    if (scanned && countsAsNewScan(scanned, safeStorage(), Date.now())) api.checkout.countQrScan(scanned);
    next.delete(REF_PARAM);
    setParams(next, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params, setParams]);

  return { freshCode, freshTick, resolving };
}
