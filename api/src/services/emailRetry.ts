// Reintentos para el envío de emails (lógica pura, sin config ni red, para poder testearla).
//
// Por qué: los emails se mandaban en un solo intento. Si Resend devolvía un 429 (límite de envíos
// por segundo: confirmar una venta manda hasta 3 emails seguidos) o un 5xx momentáneo, o había un
// corte de red, el email de "reserva confirmada" se perdía y solo quedaba un console.error.
// Reintentamos SOLO lo transitorio: un error permanente (dominio no verificado, email inválido)
// no mejora reintentando y solo demoraría al resto.

export interface EmailFailure {
  statusCode?: number | null; // HTTP (Resend)
  name?: string; // nombre del error de Resend, p. ej. 'rate_limit_exceeded'
  code?: string; // código de red de Node, p. ej. 'ECONNRESET'
  responseCode?: number; // código SMTP (nodemailer)
}

const TRANSIENT_RESEND = new Set(['rate_limit_exceeded', 'internal_server_error', 'application_error']);
const TRANSIENT_NET = new Set(['ECONNRESET', 'ETIMEDOUT', 'ECONNREFUSED', 'EAI_AGAIN', 'ENOTFOUND', 'EPIPE', 'ESOCKET', 'ECONNECTION', 'ETIMEOUT']);

export function isRetryableEmailError(e: EmailFailure): boolean {
  if (e.code && TRANSIENT_NET.has(e.code)) return true;
  if (e.name && TRANSIENT_RESEND.has(e.name)) return true;
  if (e.statusCode != null) return e.statusCode === 429 || e.statusCode >= 500;
  // SMTP: 4xx = falla temporal (reintentable), 5xx = permanente.
  if (e.responseCode != null) return e.responseCode >= 400 && e.responseCode < 500;
  return false;
}

/**
 * Ejecuta `fn` y reintenta si falla con un error transitorio. `delaysMs` define cuántos reintentos
 * hay y cuánto esperar antes de cada uno. Devuelve el resultado o relanza el último error.
 */
export async function withEmailRetry<T>(
  fn: () => Promise<T>,
  opts: {
    delaysMs?: number[];
    isRetryable?: (err: unknown) => boolean;
    sleep?: (ms: number) => Promise<void>;
    onRetry?: (attempt: number, err: unknown) => void;
  } = {},
): Promise<T> {
  const delays = opts.delaysMs ?? [1000, 3000];
  const retryable = opts.isRetryable ?? ((err) => isRetryableEmailError((err ?? {}) as EmailFailure));
  const sleep = opts.sleep ?? ((ms) => new Promise<void>((r) => setTimeout(r, ms)));
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn();
    } catch (err) {
      if (attempt >= delays.length || !retryable(err)) throw err;
      opts.onRetry?.(attempt + 1, err);
      await sleep(delays[attempt]);
    }
  }
}
