import { config } from '../config.js';
import {
  buildCheckoutBody, pickPayment, planPaywayRefund, toCents, type PaywayPayment,
} from './paywayLogic.js';

export class PaywayError extends Error {
  constructor(message: string, public status = 502) {
    super(message);
    this.name = 'PaywayError';
  }
}

const HOSTS = {
  sandbox: 'https://developers.decidir.com',
  live: 'https://ventasonline.payway.com.ar',
} as const;

/** ¿Hay con qué cobrar por Payway? (mock = simulado local). */
export function isPaywayConfigured(): boolean {
  if (config.PAYWAY_MODE === 'mock') return true;
  if (config.PAYWAY_MODE === 'off') return false;
  return Boolean(config.PAYWAY_PUBLIC_KEY && config.PAYWAY_PRIVATE_KEY && config.PAYWAY_SITE_ID);
}

const isMockRef = (ref: string) => ref.startsWith('mock-');

async function call<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  const mode = config.PAYWAY_MODE;
  if ((mode !== 'sandbox' && mode !== 'live') || !isPaywayConfigured()) {
    throw new PaywayError('El cobro con Payway no está disponible.', 503);
  }
  let res: Response;
  try {
    res = await fetch(`${HOSTS[mode]}${path}`, {
      method,
      headers: { apikey: config.PAYWAY_PRIVATE_KEY!, 'Content-Type': 'application/json', 'Cache-Control': 'no-cache' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
  } catch (err) {
    throw new PaywayError(`No se pudo contactar a Payway: ${(err as Error).message}`);
  }
  const text = await res.text();
  if (!res.ok) {
    // El cuerpo de error de Payway no trae datos del titular ni claves; se recorta igual.
    // Va también al registro del servidor: sin esto el motivo solo quedaba en la base.
    console.error(`[payway] ${method} ${path.split('?')[0]} → ${res.status}: ${text.slice(0, 300)}`);
    throw new PaywayError(`Payway respondió ${res.status}: ${text.slice(0, 300)}`);
  }
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new PaywayError('Payway devolvió una respuesta que no se pudo leer.');
  }
}

export interface PaywayCharge {
  /** URL a la que se manda al cliente para pagar (misma idea que el init_point de Mercado Pago). */
  redirectUrl: string;
  /** operation_id: lo único que después permite encontrar el pago. Hay que guardarlo. */
  operationId: string;
}

export async function createPaywayCharge(input: {
  reference: string; webOrigin: string; totalArs: number; description: string;
}): Promise<PaywayCharge> {
  if (config.PAYWAY_MODE === 'mock') {
    return {
      redirectUrl: `${input.webOrigin}/checkout/payway-sandbox?order=${encodeURIComponent(input.reference)}`,
      operationId: `mock-${input.reference}`,
    };
  }
  const ref = encodeURIComponent(input.reference);
  const data = await call<{ operation_id?: string; payment_link?: string }>(
    'POST', '/api/v1/checkout-payment-button/link',
    buildCheckoutBody({
      site: config.PAYWAY_SITE_ID ?? '', templateId: config.PAYWAY_TEMPLATE_ID, publicKey: config.PAYWAY_PUBLIC_KEY ?? '',
      totalArs: input.totalArs, description: input.description,
      successUrl: `${input.webOrigin}/checkout/success?order=${ref}`,
      cancelUrl: `${input.webOrigin}/checkout/failure?order=${ref}`,
      notificationsUrl: `${config.WEBHOOK_PUBLIC_URL ?? input.webOrigin}/api/checkout/pw?ref=${ref}`,
    }),
  );
  if (!data.operation_id || !data.payment_link) throw new PaywayError('Payway no devolvió el link de pago.');
  return { redirectUrl: data.payment_link, operationId: data.operation_id };
}

export interface PaywayResolution {
  payment: PaywayPayment | null;
  amountMismatch: boolean;
  inReview: boolean;
}

/**
 * Qué pasó con un link: se busca en el historial del checkout el pago que generó y después se
 * consulta el pago en sí (el historial no se usa como fuente del estado ni del monto).
 */
export async function resolvePaywayOperation(operationId: string, totalArs: number): Promise<PaywayResolution> {
  const none = { payment: null, amountMismatch: false, inReview: false };
  // El modo simulado se resuelve desde su pantalla, no consultando.
  if (config.PAYWAY_MODE === 'mock' || isMockRef(operationId)) return none;
  const query = new URLSearchParams({ platform: 'SDK-Node', site_id: config.PAYWAY_SITE_ID ?? '', operation_id: operationId });
  const history = await call<{ history?: Array<{ operation_id?: string; charge_id?: string }> }>(
    'GET', `/api/v1/checkout-payment-button/get-history?${query}`,
  );
  const ids = [...new Set((history.history ?? [])
    .filter((h) => h.operation_id === operationId && /^\d+$/.test(h.charge_id ?? ''))
    .map((h) => h.charge_id as string))];
  if (ids.length === 0) return none;
  const payments = await Promise.all(ids.map((id) => call<PaywayPayment>('GET', `/api/v2/payments/${id}`)));
  return pickPayment(payments, { totalArs, site: config.PAYWAY_SITE_ID ?? '' });
}

/**
 * Reintegra un pago de Payway. Sin `amountArs` devuelve todo el saldo. `recordedArs` es lo ya
 * reintegrado según nuestra base: evita devolver dos veces al reintentar un parcial.
 */
export async function refundPaywayPayment(input: {
  paymentId: string; amountArs?: number; recordedArs: number;
}): Promise<{ id: string | number | null; amount: number | null }> {
  const amountCents = input.amountArs == null ? undefined : toCents(input.amountArs);
  const path = `/api/v2/payments/${encodeURIComponent(input.paymentId)}`;

  if (amountCents == null) {
    const current = await call<PaywayPayment>('GET', path);
    // Ya anulado (reintento de un total que sí había salido): no hay nada que pedir.
    if (current.status === 'annulled' || current.status === 'refunded') return { id: null, amount: null };
  } else {
    const list = await call<{ parent?: { history?: Array<{ amount?: number; status?: string }> } }>('GET', `${path}/refunds`);
    const done = (list.parent?.history ?? []).filter((r) => r.status === 'approved')
      .reduce((sum, r) => sum + (r.amount ?? 0), 0);
    const plan = planPaywayRefund({ refundedAtPaywayCents: done, recordedCents: toCents(input.recordedArs), amountCents });
    if (plan === 'already_done') return { id: null, amount: input.amountArs ?? null };
    if (plan === 'mismatch') {
      throw new PaywayError('Este pago tiene reintegros en Payway que no coinciden con los registrados acá. Revisalo en el portal de Payway antes de volver a devolver.', 409);
    }
  }

  const data = await call<{ id?: number; amount?: number; status?: string }>(
    'POST', `${path}/refunds`, amountCents == null ? {} : { amount: amountCents },
  );
  if (data.status !== 'approved') throw new PaywayError(`Payway no aprobó el reintegro (estado: ${data.status ?? 'desconocido'}).`);
  return { id: data.id ?? null, amount: data.amount != null ? data.amount / 100 : null };
}
