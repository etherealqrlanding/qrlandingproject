import type { AboutContent, ApiResponse, Category, FaqContent, ProductDetail, ProductSummary, TermsContent } from '../types/api';

const API_URL = (import.meta.env.VITE_API_URL as string | undefined) ?? 'http://localhost:4000';

class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
    this.name = 'ApiError';
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      'ngrok-skip-browser-warning': 'true',
      ...init?.headers,
    },
    credentials: 'include',
  });
  if (!res.ok) {
    let message = `Request failed: ${res.status}`;
    try {
      const body = await res.json();
      if (body?.error) message = body.error;
    } catch {
      /* ignore */
    }
    throw new ApiError(res.status, message);
  }
  const body = (await res.json()) as ApiResponse<T>;
  return body.data;
}

export interface CheckoutInput {
  option_id: number;
  service_date: string;          // YYYY-MM-DD
  adults: number;
  children: number;
  infants?: number;
  customer: {
    name: string;
    email: string;
    phone?: string | null;
    nationality?: string | null;
    dni?: string | null;
  };
  ref_code?: string | null;
  utm?: { source?: string; medium?: string; campaign?: string };
  transfer_qty?: number;
  transfer_hotel?: string | null;
  transfer_room?: string | null;
  terms_accepted: boolean;
}

export interface CheckoutResponse {
  order_public_id: string;
  preference_id: string;
  init_point: string;
  sandbox_init_point: string;
  total_usd: number;
  total_ars: number;
  exchange_rate: number;
}

export interface OrderStatus {
  public_id: string;
  order_number?: number;
  status: 'pending' | 'paid' | 'failed' | 'cancelled' | 'refunded' | 'expired';
  total_usd: number;
  total_ars: number;
  customer_email: string;
  customer_name: string;
  payment_method: 'mercadopago' | 'cash' | 'pix';
  // Solo presentes en órdenes de PIX (para la página de pago).
  pix_qrcode?: string | null;
  pix_expires_at?: string | null;
  pix_fiat_amount_brl?: number | null;
  // Presentes mientras el pago todavía no se confirmó y lo que hay es un cupo
  // congelado (checkout_hold), no una orden real todavía.
  is_hold?: boolean;
  hold_expires_at?: string | null;
  // Solo en holds de tarjeta: quién está cobrando, y si se puede ofrecer "probar con otra vía"
  // (el pago con Mercado Pago falló y hay Payway prendido).
  card_provider?: 'mercadopago' | 'payway' | null;
  card_fallback_available?: boolean;
  mp_refresh_available?: boolean;
}

export interface CashCheckoutResponse {
  order_public_id: string;
  total_usd: number;
}

export interface PixCheckoutResponse {
  order_public_id: string;
  nautt_order_uuid: string;
  pix_qrcode: string;
  pix_expires_at: string | null;
  fiat_brl: number;
  total_usd: number;
}

export interface SellerPublicInfo {
  /** Presentación al pasajero (migr. 088). El nombre interno del recomendador ya no viaja al público. */
  welcome_mode: 'neutro' | 'hotel' | 'conserje';
  /** Único nombre visible; solo viene en 'hotel'. */
  public_name: string | null;
  /** Solo elige los pasos del cartel; no se muestra. */
  kind: string | null;
  is_permanent: boolean;
  card_enabled: boolean;
  // Solo viene poblado si el admin habilitó la personalización de landing para este
  // vendedor (socios comerciales) — ver components/RefBadge.tsx.
  branding: { logo_url: string | null; tagline: string | null; public_phone: string | null } | null;
}

export interface OrderVerification {
  public_id: string;
  order_number?: number;
  status: 'pending' | 'paid' | 'failed' | 'cancelled' | 'refunded' | 'expired';
  customer_name: string;
  product_name: string;
  option_name: string;
  service_date: string;
  adults: number;
  children: number;
  transfer_qty: number;
  infants: number;
  updated_at: string;
}

export interface AvailabilityDay {
  date: string;
  status: 'available' | 'low' | 'full' | 'closed';
  reason?: string;
  remaining?: number;
}

export const api = {
  hotels: () => request<Array<{ name: string; address: string; zone: string; active: boolean }>>('/api/hotels'), // request() ya devuelve `data`
  push: {
    publicKey: () => request<{ enabled: boolean; key: string | null }>('/api/push/public-key'),
  },
  categories: {
    list: () => request<Category[]>('/api/categories'),
  },
  products: {
    list: (params?: { category?: string }) => {
      const qs = params?.category ? `?category=${encodeURIComponent(params.category)}` : '';
      return request<ProductSummary[]>(`/api/products${qs}`);
    },
    bySlug: (slug: string) => request<ProductDetail>(`/api/products/${encodeURIComponent(slug)}`),
  },
  availability: {
    forOption: (optionId: number, from: string, to: string, pax?: number) =>
      request<AvailabilityDay[]>(
        `/api/options/${optionId}/availability?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}${pax ? `&pax=${pax}` : ''}`,
      ),
    remainingForDate: (optionId: number, date: string) =>
      request<{ remaining: number; capacity: number; status: string; reason?: string }>(
        `/api/options/${optionId}/capacity?date=${encodeURIComponent(date)}`,
      ),
  },
  settings: {
    bookingCutoff: () => request<{ time: string | null }>('/api/settings/booking-cutoff'),
    bookingHorizon: () => request<{ months: number | null }>('/api/settings/booking-horizon'),
    exchangeRate: () => request<{ rate: number }>('/api/settings/exchange-rate'),
    whatsapp: () => request<{ number: string | null }>('/api/settings/whatsapp'),
    paymentMethods: () => request<{ card: boolean; pix: boolean; card_primary: string | null; card_fallback: string | null }>('/api/settings/payment-methods', { cache: 'no-store' }),
  },
  status: {
    maintenance: () => request<{ maintenance: boolean }>('/health/status'),
  },
  content: {
    about: () => request<AboutContent>('/api/content/about'),
    faq: () => request<FaqContent>('/api/content/faq'),
    terms: () => request<TermsContent>('/api/content/terms'),
  },
  checkout: {
    createPreference: (input: CheckoutInput) =>
      request<CheckoutResponse>('/api/checkout/preferences', {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    createCashOrder: (input: CheckoutInput) =>
      request<CashCheckoutResponse>('/api/checkout/cash', {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    createPixOrder: (input: CheckoutInput) =>
      request<PixCheckoutResponse>('/api/checkout/pix', {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    refreshPix: (publicId: string) =>
      request<PixCheckoutResponse>(
        `/api/checkout/orders/${encodeURIComponent(publicId)}/pix-refresh`,
        { method: 'POST' },
      ),
    // Regenera el link de Mercado Pago para el MISMO hold cuando el anterior venció —
    // sin reiniciar el checkout ni perder el cupo (si todavía sigue disponible).
    // Respaldo de tarjeta: cobra el MISMO cupo con otra vía (Payway) tras fallar Mercado Pago.
    cardFallback: (publicId: string) =>
      request<{ order_public_id: string; init_point: string }>(
        `/api/checkout/orders/${encodeURIComponent(publicId)}/card-fallback`,
        { method: 'POST' },
      ),
    // Solo desarrollo local (PAYWAY_MODE=mock): resuelve el cobro simulado de Payway.
    resolvePaywaySandbox: (publicId: string, outcome: 'approved' | 'rejected') =>
      request<{ outcome: string; applied: boolean }>(
        `/api/checkout/payway-sandbox/${encodeURIComponent(publicId)}/resolve`,
        { method: 'POST', body: JSON.stringify({ outcome }) },
      ),
    refreshMp: (publicId: string) =>
      request<CheckoutResponse>(
        `/api/checkout/orders/${encodeURIComponent(publicId)}/mp-refresh`,
        { method: 'POST' },
      ),
    getOrder: (publicId: string) =>
      request<OrderStatus>(`/api/checkout/orders/${encodeURIComponent(publicId)}`),
    syncOrder: (publicId: string) =>
      request<{ status: OrderStatus['status']; synced: boolean }>(
        `/api/checkout/orders/${encodeURIComponent(publicId)}/sync`,
        { method: 'POST' },
      ),
    // Traduce el alias del recomendador (foco.toro) o su código viejo al código que usa todo el circuito de ventas.
    resolveRef: (token: string) =>
      request<{ code: string }>(`/api/ref/${encodeURIComponent(token)}`, { cache: 'no-store' }),
    // Suma un escaneo del QR. keepalive: se manda igual si cierran la página enseguida. Si falla no se avisa: es solo un contador.
    countQrScan: (code: string) => {
      fetch(`${API_URL}/api/ref/${encodeURIComponent(code)}/scan`, { method: 'POST', keepalive: true }).catch(() => {});
    },
    sellerInfo: (code: string) =>
      request<SellerPublicInfo>(`/api/checkout/seller-info?code=${encodeURIComponent(code)}`, { cache: 'no-store' }),
    verify: (publicId: string) =>
      request<OrderVerification>(`/api/checkout/orders/${encodeURIComponent(publicId)}/verify`, { cache: 'no-store' }),
  },
};

export { ApiError };
