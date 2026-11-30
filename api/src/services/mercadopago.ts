// Wrapper sobre el SDK oficial de Mercado Pago.
// Solo lo que necesitamos para Checkout Pro: crear preference + buscar pago.
import { MercadoPagoConfig, Preference, Payment, PaymentRefund } from 'mercadopago';
import { config } from '../config.js';

const mpClient = new MercadoPagoConfig({
  accessToken: config.MP_ACCESS_TOKEN,
  options: {
    timeout: 10_000,
    integratorId: config.MP_INTEGRATOR_ID || undefined,
  },
});

const preferenceApi = new Preference(mpClient);
const paymentApi = new Payment(mpClient);
const refundApi = new PaymentRefund(mpClient);

export interface CreatePreferenceInput {
  orderPublicId: string;             // UUID del checkout_hold (o de la orden, en flujos que no pasan por hold)
  title: string;                     // descripción del producto (ej: "Cena Show VIP — Casa Emblema")
  totalArs: number;                  // monto total en pesos argentinos
  quantityAdults: number;
  quantityChildren: number;
  customer: {
    name: string;
    email: string;
    phone?: string;
  };
  metadata: {
    order_id: string;
    seller_ref: string | null;
    option_id: number;
    product_slug: string;
    service_date: string;
  };
  webOrigin: string;                  // URL de retorno del frontend
  // Si viene, la preference deja de ser pagable pasado ese tiempo — alineado al TTL del
  // checkout_hold que la generó, así el link de MP y nuestro cupo congelado vencen juntos.
  expiresInMinutes?: number;
}

export async function createPreference(input: CreatePreferenceInput): Promise<{ id: string; init_point: string; sandbox_init_point: string }> {
  const totalQty = input.quantityAdults + input.quantityChildren;
  if (totalQty < 1) throw new Error('Quantity must be at least 1');

  // MP exige back_urls públicos con HTTPS para usar auto_return.
  // En desarrollo (localhost / ngrok http) lo desactivamos para que la preference
  // se cree igual; el usuario vuelve manualmente con el botón "Volver al sitio".
  const isLocalOrigin = /localhost|127\.0\.0\.1|192\.168\./.test(input.webOrigin);

  // MP recomienda 1 item por cobro con quantity y unit_price.
  // Como el precio adulto y menor pueden diferir, mandamos el TOTAL como un solo item
  // y la cantidad como 1, para que el desglose sea preciso. La cantidad real va en metadata.
  const result = await preferenceApi.create({
    body: {
      external_reference: input.orderPublicId,
      items: [
        {
          id: input.metadata.product_slug,
          title: input.title,
          quantity: 1,
          unit_price: input.totalArs,
          currency_id: 'ARS',
        },
      ],
      payer: {
        name: input.customer.name,
        email: input.customer.email,
        phone: input.customer.phone ? { number: input.customer.phone } : undefined,
      },
      back_urls: {
        success: `${input.webOrigin}/checkout/success?order=${input.orderPublicId}`,
        failure: `${input.webOrigin}/checkout/failure?order=${input.orderPublicId}`,
        pending: `${input.webOrigin}/checkout/pending?order=${input.orderPublicId}`,
      },
      ...(isLocalOrigin ? {} : { auto_return: 'approved' as const }),
      notification_url: `${config.WEBHOOK_PUBLIC_URL ?? input.webOrigin}/api/checkout/webhook`,
      statement_descriptor: 'TANGO QR',
      metadata: input.metadata,
      binary_mode: false,
      // Sin medios en efectivo (Rapipago, Pago Fácil) ni cajero: el cupón tarda días en
      // pagarse mientras la reserva temporal del cupo vence a los 30 min → pagos "tardíos"
      // sobre cupos ya liberados, y un cupón que vence después puede llegar sobre una orden
      // pagada por otro medio. Decisión del negocio (2026-11-28): solo tarjeta y dinero en cuenta.
      payment_methods: {
        excluded_payment_types: [{ id: 'ticket' }, { id: 'atm' }],
      },
      ...(input.expiresInMinutes != null ? {
        expires: true,
        expiration_date_from: new Date().toISOString(),
        expiration_date_to: new Date(Date.now() + input.expiresInMinutes * 60_000).toISOString(),
      } : {}),
    },
  });

  if (!result.id || !result.init_point) {
    throw new Error('MP preference response missing id/init_point');
  }
  return {
    id: result.id,
    init_point: result.init_point,
    sandbox_init_point: result.sandbox_init_point ?? result.init_point,
  };
}

export async function fetchPayment(paymentId: string) {
  return paymentApi.get({ id: paymentId });
}

// Busca el pago asociado a una orden por su external_reference (= public_id de la orden).
// Sirve de respaldo cuando el webhook no llegó: consultamos MP directamente.
// Devuelve el pago aprobado si existe; sino el más reciente; null si no hay ninguno.
export async function searchPaymentByExternalRef(externalReference: string): Promise<{
  id?: number | string; status?: string; payment_method_id?: string; external_reference?: string; date_approved?: string;
  /** Algún intento sigue sin resolverse (en revisión, autorizado): todavía puede aprobarse. */
  inProgress: boolean;
} | null> {
  const res = await paymentApi.search({ options: { external_reference: externalReference } });
  const results = (res.results ?? []) as Array<{
    id?: number | string; status?: string; payment_method_id?: string; external_reference?: string;
  }>;
  if (results.length === 0) return null;
  const inProgress = results.some((p) => isMpPaymentInProgress(p.status));
  return { ...(results.find((p) => p.status === 'approved') ?? results[results.length - 1]), inProgress };
}

export function isMpPaymentInProgress(status: string | undefined): boolean {
  return ['pending', 'in_process', 'authorized', 'in_mediation'].includes(status ?? '');
}

/**
 * Refund completo o parcial de un pago.
 * Si amount es undefined, refund total. Si es número, refund parcial por ese monto en ARS.
 *
 * MP devuelve un objeto con el refund creado. Si el pago era con tarjeta, los fondos
 * vuelven a la tarjeta en 2-5 días hábiles. Si era efectivo/transferencia, depende del medio.
 */
export async function refundPayment(paymentId: string, amount?: number, idempotencyKey?: string) {
  // La idempotency key es CLAVE: ante un doble clic, un reintento por timeout o un
  // reproceso, MP devuelve el mismo refund en vez de crear uno nuevo → nunca se
  // reintegra dos veces. La key debe ser determinística por intento de refund.
  const requestOptions = idempotencyKey ? { idempotencyKey } : undefined;
  return refundApi.create({
    payment_id: paymentId,
    body: amount != null ? { amount } : {},
    requestOptions,
  });
}

export type MpPaymentStatus =
  | 'approved'
  | 'pending'
  | 'authorized'
  | 'in_process'
  | 'in_mediation'
  | 'rejected'
  | 'cancelled'
  | 'refunded'
  | 'charged_back';

export function mapMpStatusToOrderStatus(mpStatus: string | null | undefined):
  'pending' | 'paid' | 'failed' | 'cancelled' | 'refunded' {
  switch (mpStatus) {
    case 'approved':
    case 'authorized':
      return 'paid';
    case 'rejected':
      return 'failed';
    case 'cancelled':
      return 'cancelled';
    case 'refunded':
    case 'charged_back':
      return 'refunded';
    case 'pending':
    case 'in_process':
    case 'in_mediation':
    default:
      return 'pending';
  }
}
