// Pasarelas IMITADAS para el banco de pruebas (Mercado Pago, Payway, PIX/Nautt y el login) y un
// bloqueo de red: nada puede salir de esta computadora, así que no hay forma de mover plata real
// aunque el .env tenga credenciales productivas. Hay que instalar esto ANTES de importar la API.
//
// Las imitaciones copian lo que se verificó de cada proveedor; si uno contesta distinto en la
// realidad, esto no lo ve (para eso está la prueba contra su entorno real).
import { createRequire } from 'node:module';
import net from 'node:net';
import { randomUUID } from 'node:crypto';

export const NAUTT_URL = 'http://nautt.banco.invalid';
export const SUPABASE_URL = 'http://supabase.banco.invalid';
export const PAYWAY_SITE = '11111111';

const LOCAL = new Set(['localhost', '127.0.0.1', '::1', '0.0.0.0']);

export const bloqueados: string[] = [];

type Json = Record<string, any>;

export const mp = {
  preferencias: [] as Json[],
  pagos: new Map<string, Json>(),
  reintegros: [] as { pago: string; monto: number; clave: string; id: number }[],
  caido: false,
  seq: 900000,
  /** El cliente intenta pagar el link de una referencia (reserva, orden o ampliación). */
  pagar(ref: string, status = 'approved', opts: { monto?: number; fecha?: Date } = {}): string {
    const pref = [...this.preferencias].reverse().find((p) => p.ref === ref);
    if (!pref) throw new Error(`Mercado Pago: no hay link para ${ref}`);
    const id = String(++this.seq);
    this.pagos.set(id, {
      id: Number(id), status, external_reference: ref, payment_method_id: 'visa',
      transaction_amount: opts.monto ?? pref.monto,
      date_approved: status === 'approved' ? (opts.fecha ?? new Date()).toISOString() : null,
    });
    return id;
  },
  cambiar(id: string, status: string): void {
    this.pagos.get(id)!.status = status;
    if (status === 'approved') this.pagos.get(id)!.date_approved = new Date().toISOString();
  },
  devuelto(id: string): number {
    return this.reintegros.filter((r) => r.pago === id).reduce((s, r) => s + r.monto, 0);
  },
};

export const payway = {
  links: new Map<string, { ref: string; centavos: number; link: string }>(),
  pagos: new Map<string, Json>(),
  reintegros: new Map<string, { id: number; amount: number; status: string }[]>(),
  rechazosDeLink: [] as string[],
  caido: false,
  seq: 700000,
  operacionDe(ref: string): string | undefined {
    return [...this.links].reverse().find(([, l]) => l.ref === ref)?.[0];
  },
  pagar(ref: string, status = 'approved', opts: { centavos?: number } = {}): string {
    const op = this.operacionDe(ref);
    if (!op) throw new Error(`Payway: no hay link para ${ref}`);
    const id = String(++this.seq);
    // Payway informa la hora de Argentina rotulada como UTC.
    const hora = new Date(Date.now() - 3 * 3_600_000).toISOString().slice(0, 16) + 'Z';
    this.pagos.set(id, {
      id: Number(id), op, status, amount: opts.centavos ?? this.links.get(op)!.centavos,
      currency: 'ars', site_id: PAYWAY_SITE, date: hora,
    });
    return id;
  },
  devuelto(id: string): number {
    return (this.reintegros.get(id) ?? []).reduce((s, r) => s + r.amount, 0);
  },
};

export const nautt = {
  ordenes: new Map<string, { status: string; ref: string; brl: number }>(),
  caido: false,
  de(ref: string): string | undefined {
    return [...this.ordenes].reverse().find(([, o]) => o.ref === ref)?.[0];
  },
  pagar(uuid: string): void { this.ordenes.get(uuid)!.status = 'paid'; },
};

/** Usuarios del login simulado: token → { id, email }. */
export const usuarios = new Map<string, { id: string; email: string }>();

const json = (status: number, body: unknown): Response => {
  const res = new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  // El SDK de Mercado Pago usa node-fetch y pide headers.raw().
  (res.headers as unknown as { raw: () => Json }).raw = () => ({});
  return res;
};

function responderMp(method: string, url: URL, body: Json, headers: Headers): Response {
  url.pathname = url.pathname.replace(/\/+$/, ''); // el SDK agrega barra final
  if (mp.caido) return json(401, { message: 'servicio no disponible (simulado)', status: 401 });
  if (method === 'POST' && url.pathname === '/checkout/preferences') {
    const id = `pref-${randomUUID()}`;
    mp.preferencias.push({ id, ref: body.external_reference, monto: body.items[0].unit_price, vence: body.expiration_date_to ?? null });
    return json(201, { id, init_point: `https://mp.banco.invalid/pagar/${id}`, sandbox_init_point: `https://mp.banco.invalid/pagar/${id}` });
  }
  if (url.pathname === '/v1/payments/search') {
    const ref = url.searchParams.get('external_reference');
    return json(200, { results: [...mp.pagos.values()].filter((p) => p.external_reference === ref) });
  }
  const m = /^\/v1\/payments\/(\d+)(\/refunds)?$/.exec(url.pathname);
  if (m) {
    const pago = mp.pagos.get(m[1]);
    if (!pago) return json(404, { status: 404, error: 'not_found', message: 'Payment not found' });
    if (!m[2]) return json(200, pago);
    const clave = headers.get('x-idempotency-key') ?? randomUUID();
    const repetido = mp.reintegros.find((r) => r.clave === clave);
    if (repetido) return json(201, { id: repetido.id, amount: repetido.monto });
    const saldo = Math.round((pago.transaction_amount - mp.devuelto(m[1])) * 100) / 100;
    const monto = body.amount ?? saldo;
    if (pago.status !== 'approved' || monto > saldo + 0.001) return json(400, { status: 400, message: 'No se puede reintegrar ese monto' });
    const id = ++mp.seq;
    mp.reintegros.push({ pago: m[1], monto, clave, id });
    if (Math.abs(saldo - monto) < 0.01) pago.status = 'refunded';
    return json(201, { id, amount: monto });
  }
  return json(404, { status: 404, message: `ruta de MP no imitada: ${url.pathname}` });
}

function responderPayway(method: string, url: URL, body: Json): Response {
  if (payway.caido) return json(503, { message: 'servicio no disponible (simulado)' });
  const invalido = (param: string) => {
    payway.rechazosDeLink.push(param);
    return json(400, { error_type: 'invalid_request_error', validation_errors: [{ code: 'param_required', param }] });
  };
  if (method === 'POST' && url.pathname === '/api/v1/checkout-payment-button/link') {
    // Límites verificados contra Payway el 2026-11-29.
    if (!body.template_id) return invalido('template_id');
    if (!body.site || !body.public_apikey) return invalido('site');
    if (!body.products?.[0]?.description || body.products[0].description.length > 50) return invalido('products[].description');
    for (const k of ['cancel_url', 'notifications_url']) if (!body[k] || body[k].length > 100) return invalido(k);
    const op = `${PAYWAY_SITE}T${Date.now()}${payway.links.size}`;
    const ref = new URL(body.success_url).searchParams.get('order') ?? '';
    const link = `https://payway.banco.invalid/web/checkout/${randomUUID()}`;
    payway.links.set(op, { ref, centavos: Math.round(body.total_price * 100), link });
    return json(201, { operation_id: op, payment_link: link });
  }
  if (url.pathname === '/api/v1/checkout-payment-button/get-history') {
    const op = url.searchParams.get('operation_id');
    const history = [...payway.pagos.values()].filter((p) => p.op === op).map((p) => ({ operation_id: op, charge_id: String(p.id) }));
    return json(200, { history });
  }
  const m = /^\/api\/v2\/payments\/(\d+)(\/refunds)?$/.exec(url.pathname);
  if (m) {
    const pago = payway.pagos.get(m[1]);
    if (!pago) return json(404, { message: 'not found' });
    if (!m[2]) return json(200, pago);
    const lista = payway.reintegros.get(m[1]) ?? [];
    if (method === 'GET') return json(200, { parent: { history: lista } });
    if (pago.status !== 'approved') return json(400, { error_type: 'invalid_status_error', validation_errors: { status: pago.status } });
    const saldo = pago.amount - payway.devuelto(m[1]);
    const monto = body.amount ?? saldo;
    if (monto > saldo) return json(400, { error_type: 'invalid_amount' });
    const r = { id: ++payway.seq, amount: monto, status: 'approved' };
    payway.reintegros.set(m[1], [r, ...lista]);
    if (monto === saldo) pago.status = 'annulled';
    return json(201, r);
  }
  return json(404, { message: `ruta de Payway no imitada: ${url.pathname}` });
}

function responderNautt(method: string, url: URL, body: Json): Response {
  if (nautt.caido) return json(503, { message: 'servicio no disponible (simulado)' });
  if (url.pathname === '/api/v2/pricing/panel/buy') {
    const usd = Number(body.amount_usd);
    return json(200, { data: { quote_uuid: randomUUID(), amount: usd * 5, amount_usd: usd, price: 5 } });
  }
  if (method === 'POST' && url.pathname === '/api/v2/orders/onramp') {
    const uuid = randomUUID();
    const ref = body.additional_infos?.find((i: Json) => i.key === 'order_ref')?.value ?? '';
    nautt.ordenes.set(uuid, { status: 'new', ref, brl: 500 });
    return json(201, { data: {
      uuid, status: 'new', fiat_amount: '500.00', expire_at: new Date(Date.now() + 30 * 60_000).toISOString(),
      payment_data: { pix_qrcode: `00020126-banco-${uuid}` },
    } });
  }
  const m = /^\/api\/v2\/orders\/([0-9a-f-]+)$/.exec(url.pathname);
  const o = m && nautt.ordenes.get(m[1]);
  if (o) return json(200, { data: { uuid: m![1], status: o.status, payment_data: {} } });
  return json(404, { message: 'not found' });
}

/** Entorno de PRUEBAS de Payway: el único destino externo que el nivel 2 deja pasar. */
const PAYWAY_PRUEBAS = 'developers.decidir.com';

export function instalarPasarelas(opciones: { paywayReal?: boolean } = {}): void {
  const permitidos = new Set(opciones.paywayReal ? [...LOCAL, PAYWAY_PRUEBAS] : LOCAL);
  const real = globalThis.fetch;
  const falso = async (input: any, init: any = {}): Promise<Response> => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? String(input) : input.url);
    if (permitidos.has(url.hostname)) return real(input, init);
    const method = String(init.method ?? input?.method ?? 'GET').toUpperCase();
    const headers = new Headers(init.headers ?? input?.headers ?? {});
    const body: Json = typeof init.body === 'string' && init.body ? JSON.parse(init.body) : {};
    if (url.hostname === 'api.mercadopago.com') return responderMp(method, url, body, headers);
    if (url.hostname === 'developers.decidir.com') return responderPayway(method, url, body);
    if (url.hostname === new URL(NAUTT_URL).hostname) return responderNautt(method, url, body);
    if (url.hostname === new URL(SUPABASE_URL).hostname) {
      const u = usuarios.get((headers.get('authorization') ?? '').replace(/^Bearer /, ''));
      return u ? json(200, { id: u.id, email: u.email, aud: 'authenticated' }) : json(401, { message: 'token inválido' });
    }
    bloqueados.push(`${method} ${url.hostname}${url.pathname}`);
    throw new Error(`Banco de pruebas: salida de red bloqueada a ${url.hostname}`);
  };
  globalThis.fetch = falso as typeof fetch;

  // El SDK de Mercado Pago no usa fetch global sino node-fetch: se le entrega el mismo imitador.
  const require = createRequire(import.meta.url);
  const sdk = createRequire(require.resolve('mercadopago'));
  const ruta = sdk.resolve('node-fetch');
  sdk.cache[ruta] = { id: ruta, filename: ruta, loaded: true, exports: falso } as never;

  // Última barrera: ninguna conexión fuera de la computadora (SMTP, o cualquier otra cosa).
  const conectar = net.Socket.prototype.connect;
  net.Socket.prototype.connect = function (this: net.Socket, ...args: any[]) {
    const o = Array.isArray(args[0]) ? args[0][0] : args[0];
    const host = typeof o === 'object' ? (o.path ? 'localhost' : o.host ?? 'localhost') : typeof args[1] === 'string' ? args[1] : 'localhost';
    if (!permitidos.has(host)) {
      bloqueados.push(`conexión a ${host}`);
      throw new Error(`Banco de pruebas: conexión bloqueada a ${host}`);
    }
    return conectar.apply(this, args as never);
  } as typeof conectar;
}
