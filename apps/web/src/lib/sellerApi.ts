// Cliente para los endpoints /api/seller/*: añade Authorization: Bearer <jwt>
import type { QrScans } from './sellerQrScans';
import { supabase } from './supabase';

const API_URL = (import.meta.env.VITE_API_URL as string | undefined) ?? 'http://localhost:4000';

export class SellerApiError extends Error {
  constructor(public status: number, message: string, public details?: unknown) {
    super(message);
    this.name = 'SellerApiError';
  }
  get isAuthError(): boolean { return this.status === 401 || this.status === 403; }
  get isTransient(): boolean { return this.status === 0 || this.status >= 500; }
}

let refreshInFlight: Promise<string | null> | null = null;

async function refreshOnce(): Promise<string | null> {
  if (!refreshInFlight) {
    refreshInFlight = (async () => {
      const { data: refreshed, error } = await supabase.auth.refreshSession();
      if (error || !refreshed.session) return null;
      return refreshed.session.access_token;
    })().finally(() => {
      setTimeout(() => { refreshInFlight = null; }, 100);
    });
  }
  return refreshInFlight;
}

function isTokenNearExpiry(session: { expires_at?: number } | null): boolean {
  if (!session?.expires_at) return false;
  return session.expires_at * 1000 - Date.now() < 60_000;
}

async function getValidToken(forceRefresh = false): Promise<string> {
  const { data } = await supabase.auth.getSession();
  let token = data.session?.access_token;

  if (forceRefresh || isTokenNearExpiry(data.session)) {
    const refreshed = await refreshOnce();
    if (refreshed) token = refreshed;
    else throw new SellerApiError(401, 'Session expired');
  }

  if (!token) throw new SellerApiError(401, 'No active session');
  return token;
}

async function doFetch(path: string, token: string, init?: RequestInit): Promise<Response> {
  return fetch(`${API_URL}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      'ngrok-skip-browser-warning': 'true',
      Authorization: `Bearer ${token}`,
      ...init?.headers,
    },
  });
}

async function publicRequest<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, {
      ...init,
      headers: { 'Content-Type': 'application/json', 'ngrok-skip-browser-warning': 'true', ...init?.headers },
    });
  } catch (err) {
    throw new SellerApiError(0, `Sin conexión con el servidor: ${(err as Error).message}`);
  }
  if (!res.ok) {
    let message = `Request failed: ${res.status}`;
    try { const body = await res.json(); message = body?.error ?? message; } catch { /* ignore */ }
    throw new SellerApiError(res.status, message);
  }
  const body = await res.json();
  return body.data;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let token: string;
  try {
    token = await getValidToken();
  } catch (err) {
    if (err instanceof SellerApiError) throw err;
    throw new SellerApiError(0, 'Network error obtaining session');
  }

  let res: Response;
  try {
    res = await doFetch(path, token, init);
  } catch (err) {
    throw new SellerApiError(0, `Sin conexión con el servidor: ${(err as Error).message}`);
  }

  if (res.status === 401) {
    try {
      token = await getValidToken(true);
      res = await doFetch(path, token, init);
    } catch {
      await supabase.auth.signOut().catch(() => {});
      throw new SellerApiError(401, 'Tu sesión expiró. Volvé a iniciar sesión.');
    }
  }

  if (!res.ok) {
    let message = `Request failed: ${res.status}`;
    let details;
    try {
      const body = await res.json();
      message = body?.error ?? message;
      details = body?.details;
    } catch { /* ignore */ }
    throw new SellerApiError(res.status, message, details);
  }
  const body = await res.json();
  return body.data;
}

export interface SellerMe {
  id: number;
  code: string;
  /** Alias `palabra.palabra`: lo que le dice al cliente (tangoqr.net/foco.toro). */
  alias: string;
  name: string;
  contact_email: string | null;
  contact_phone: string | null;
  kind: string | null;
  is_permanent: boolean;
  card_enabled: boolean;
  team_pin_required: boolean;
  landing_customization_enabled: boolean;
  logo_url: string | null;
  tagline: string | null;
  public_phone: string | null;
  // Comisión base de TU perfil -- la comisión efectiva de una venta puntual puede ser
  // distinta según el servicio (ver sellerApi.productsCommission).
  base_commission_percent: number;
  orders_paid: number;
  revenue_paid_usd: number;
  revenue_paid_ars: number;
  commission_earned_usd: number;
  commission_earned_ars: number;
  commission_paid_usd: number;
  commission_paid_ars: number;
  // MP: comisión que el operador todavía te debe liquidar
  commission_pending_usd: number;
  commission_pending_ars: number;
  // Efectivo: neto que vos le tenés que rendir al operador
  net_pending_settlement_usd: number;
  net_pending_settlement_ars: number;
  unread_notifications: number;
  // "Mi equipo" (sub-vendedores) habilitado por el admin para esta cuenta — ver
  // sellers.team_enabled. Apagado, el vendedor no ve "Mi Equipo" en el nav ni puede
  // usar sus rutas, pero nada de lo que ya cargó se borra.
  team_enabled: boolean;
  // Botón flotante de WhatsApp en el portal -- lo habilita el admin solo para
  // recomendadores más estables/de confianza (ver sellers.whatsapp_button_enabled).
  whatsapp_button_enabled: boolean;
}

export interface SellerOrder {
  order_id: number;
  public_id: string;
  order_number?: number;
  status: string;
  customer_name: string;
  customer_email: string;
  customer_phone: string | null;
  customer_nationality: string | null;
  adults: number;
  children: number;
  total_usd: number;
  total_ars: number;
  exchange_rate_used: number;
  unit_price_adult_usd: number;
  unit_price_child_usd: number | null;
  subtotal_usd: number;
  transfer_qty: number;
  transfer_hotel: string | null;
  transfer_room: string | null;
  infants: number;
  infant_transfer_usd: number;
  transfer_mode: 'none' | 'optional' | 'included';
  transfer_price_usd: number;
  transfer_price_usd_palermo: number | null;
  service_date: string;
  option_id: number;
  product_name: string;
  option_name: string;
  commission_amount_usd: number;
  commission_amount_ars: number;
  net_total_usd: number | null;
  commission_percent_snapshot: number | null;
  paid_to_seller_at: string | null;
  net_settled_at: string | null;
  cash_collected_at: string | null;
  cash_collected_currency: 'ARS' | 'USD' | null;
  created_at: string;
  utm_source: string | null;
  payment_method: string;
  was_reduced: boolean;
  has_paid_addon: boolean;
  restored_at: string | null;
  seller_member_id: number | null;
  seller_member_name: string | null;
  pending_attribution_request_id: number | null;
  pending_attribution_member_name: string | null;
}

export interface PendingAttributionRequest {
  request_id: number;
  order_id: number;
  order_public_id: string;
  order_number?: number;
  customer_name: string;
  total_ars: number;
  service_date: string;
  seller_member_id: number;
  seller_member_name: string;
  created_at: string;
}

export interface SellerMember {
  id: number;
  name: string;
  email: string | null;
  phone: string | null;
  is_active: boolean;
  created_at: string;
}

export interface SellerMemberStats extends SellerMember {
  orders_paid: number;
  revenue_paid_ars: number;
}

export interface SellerPeriodStats {
  orders_paid: number;
  revenue_paid_usd: number;
  revenue_paid_ars: number;
  commission_earned_usd: number;
  commission_earned_ars: number;
  commission_paid_usd: number;
  commission_paid_ars: number;
  commission_pending_usd: number;
  commission_pending_ars: number;
  net_pending_settlement_usd: number;
  net_pending_settlement_ars: number;
}

export interface SellerAdminPinInfo {
  has_admin_pin: boolean;
  email: string | null;
}

export interface SellerBookingInput {
  option_id: number;
  service_date: string;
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
  payment_method: 'mercadopago' | 'cash' | 'pix';
  transfer_qty?: number;
  transfer_hotel?: string | null;
  transfer_room?: string | null;
  // Zona del hotel elegido -- decide si se cobra transfer_price_usd_palermo en vez
  // del precio base. Solo importa si la casa realmente distingue por zona.
  transfer_zone?: 'centro' | 'palermo';
  seller_member_id?: number | null;
  seller_member_pin?: string;
}

export interface SellerBookingResult {
  order_public_id: string;
  order_number?: number;
  payment_method: 'mercadopago' | 'cash' | 'pix';
  total_usd: number;
  total_ars?: number;
}

export interface SellerPendingAddon {
  public_id: string;
  payment_method: 'mercadopago' | 'cash';
  extra_adults: number;
  extra_children: number;
  extra_infants?: number;
  charge_usd: number;
  charge_ars: number;
  created_at: string;
  add_transfer: boolean;
  transfer_hotel: string | null;
  transfer_room: string | null;
}

/** Totales de un mes (el del pago, hora de Buenos Aires). Ganancia = incentivos online + ganancia estimada en efectivo. */
export interface SellerMonthTotals {
  gain_ars: number;
  incentives_ars: number;
  online_orders: number;
  assisted_gain_ars: number;
  assisted_orders: number;
  confirmed_orders: number;
  people: number;
}

export interface SellerMonthSummary {
  month: string; // YYYY-MM
  current: SellerMonthTotals;
  previous_month: string;
  previous: SellerMonthTotals;
}

export interface SellerAccountEntry {
  date: string;
  concept: 'incentivo' | 'rendicion';
  orders_count: number;
  total_usd: number;
  total_ars: number;
  from_date: string | null;
  to_date: string | null;
}

export interface SellerAccount {
  pending: Omit<SellerAccountEntry, 'date' | 'concept'>;
  paid_month_ars: number;
  paid_total_ars: number;
  entries: SellerAccountEntry[];
}

export interface SellerAccountOrder {
  public_id: string;
  order_number: number;
  product_name: string;
  option_name: string;
  service_date: string;
  adults: number;
  children: number;
  infants?: number | null;
  customer_name: string;
  customer_nationality: string | null;
  customer_phone: string | null;
  seller_member_name: string | null;
  status: string;
  created_at: string;
  paid_at: string | null;
  transfer_qty: number | null;
  transfer_hotel: string | null;
  transfer_room: string | null;
  payment_method: string;
  total_ars: number;
  amount_ars: number;
  /** Ya no figura en Órdenes: está en el Archivo. */
  archived: boolean;
}

export interface SellerArchivedOrder {
  id: number;
  public_id: string;
  order_number?: number;
  status: string;
  customer_name: string;
  customer_email: string;
  customer_phone: string | null;
  customer_nationality: string | null;
  total_usd: number;
  total_ars: number;
  payment_method: string;
  created_at: string;
  archived_at: string | null;
  net_settled_at: string | null;
  cancelled_by: string | null;
  cancel_reason: string | null;
  cancelled_at: string | null;
  commission_amount_ars: number | null;
  paid_to_seller_at: string | null;
  product_name: string | null;
  option_name: string | null;
  service_date: string | null;
  adults: number | null;
  children: number | null;
  infants?: number | null;
}

export interface ArchivePage<T> {
  orders: T[];
  total: number;
  page: number;
  total_pages: number;
  limit: number;
}

export interface SellerNotification {
  id: number;
  seller_id: number;
  type: 'order_paid' | 'commission_paid' | string;
  title: string;
  body: string;
  metadata: Record<string, unknown>;
  read_at: string | null;
  created_at: string;
}

// Nombre del evento global (window) que se dispara cuando llega una notificación en
// vivo por SSE — las pantallas de datos (Órdenes, Mi cuenta, el balance del
// header) lo escuchan para refrescarse solas en vez de esperar a que el vendedor
// recargue a mano. Vive acá (no en SellerLayout) para que useSellerAuth pueda
// escucharlo sin crear un import circular con el layout.
export const SELLER_NOTIFICATION_EVENT = 'seller:notification';

// Devuelve la URL del stream SSE con el token actual como query param
export async function getNotificationStreamUrl(): Promise<string | null> {
  try {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (!token) return null;
    return `${API_URL}/api/seller/me/notifications/stream?token=${encodeURIComponent(token)}`;
  } catch {
    return null;
  }
}

export const sellerApi = {
  // Avisos push en este celular (ver lib/push.ts).
  push: {
    subscribe: (subscription: unknown) =>
      request<{ ok: true }>('/api/seller/me/push/subscribe', { method: 'POST', body: JSON.stringify({ subscription }) }),
    unsubscribe: (endpoint: string) =>
      request<{ ok: true }>('/api/seller/me/push/unsubscribe', { method: 'POST', body: JSON.stringify({ endpoint }) }),
    check: (endpoint: string) =>
      request<{ subscribed: boolean }>(`/api/seller/me/push/check?endpoint=${encodeURIComponent(endpoint)}`),
    test: () => request<{ sent: number }>('/api/seller/me/push/test', { method: 'POST', body: '{}' }),
    preferences: {
      get: () => request<{ preferences: { categories: Record<string, boolean>; quiet: { enabled: boolean; from: string; to: string } }; categories: Array<{ key: string; label: string; description: string }> }>('/api/seller/me/push/preferences'),
      save: (preferences: { categories: Record<string, boolean>; quiet: { enabled: boolean; from: string; to: string } }) =>
        request<{ preferences: { categories: Record<string, boolean>; quiet: { enabled: boolean; from: string; to: string } } }>('/api/seller/me/push/preferences', { method: 'PUT', body: JSON.stringify(preferences) }),
    },
  },
  me: () => request<SellerMe>('/api/seller/me'),
  // Comisión EFECTIVA de cada tier/servicio activo del catálogo para tu perfil (base +
  // ajuste del tier, o su override puntual) -- separado del catálogo público, que
  // nunca debe filtrar esta info.
  optionsCommission: () => request<Record<number, number>>('/api/seller/me/options-commission'),
  // Mismas métricas que `me()`, recortables por sub-vendedor y/o período — usado por
  // el dashboard de estadísticas de "Mi equipo". Sin filtros, da lo mismo que `me()`.
  stats: (opts: { memberId?: number; from?: string; to?: string } = {}) => {
    const params = new URLSearchParams();
    if (opts.memberId != null) params.set('member_id', String(opts.memberId));
    if (opts.from) params.set('from', opts.from);
    if (opts.to) params.set('to', opts.to);
    const qs = params.toString();
    return request<SellerPeriodStats>(`/api/seller/me/stats${qs ? `?${qs}` : ''}`);
  },
  orders: (status?: string) => {
    const qs = status ? `?status=${encodeURIComponent(status)}` : '';
    return request<SellerOrder[]>(`/api/seller/me/orders${qs}`);
  },
  monthSummary: () => request<SellerMonthSummary>('/api/seller/me/month-summary'),
  qrScans: () => request<QrScans>('/api/seller/me/qr-scans'),
  account: () => request<SellerAccount>('/api/seller/me/account'),
  /** Reservas de una fila del historial. Sin fecha: los incentivos que faltan cobrar. */
  accountOrders: (concept: SellerAccountEntry['concept'], date: string | null) =>
    request<SellerAccountOrder[]>(`/api/seller/me/account/orders?concept=${concept}${date ? `&date=${date}` : ''}`),
  checkout: {
    create: (input: SellerBookingInput) =>
      request<SellerBookingResult>('/api/seller/me/checkout', {
        method: 'POST',
        body: JSON.stringify(input),
      }),
  },
  // collectAddons: con una ampliación en efectivo pendiente, el mismo cobro la incluye (un solo botón para todo).
  collectCash: (publicId: string, currency: 'ARS' | 'USD', member?: { seller_member_id: number; seller_member_pin: string }, collectAddons = false) =>
    request<{ ok: true; addons_collected: number; addon_warning: string | null }>(`/api/seller/me/orders/${encodeURIComponent(publicId)}/collect`, {
      method: 'POST',
      body: JSON.stringify({ currency, ...member, ...(collectAddons ? { collect_addons: true } : {}) }),
    }),
  verifyMemberPin: (sellerMemberId: number, pin: string) =>
    request<{ ok: true; member_id: number }>('/api/seller/me/verify-member-pin', {
      method: 'POST',
      body: JSON.stringify({ seller_member_id: sellerMemberId, seller_member_pin: pin }),
    }),
  verifyAdminPin: (pin: string) =>
    request<{ ok: true }>('/api/seller/me/verify-admin-pin', {
      method: 'POST',
      body: JSON.stringify({ admin_pin: pin }),
    }),
  // Reasignación directa — solo la autoriza el PIN de administrador (nunca el de un
  // sub-vendedor, ni siquiera para auto-identificarse): ver el comentario del handler
  // en api/src/routes/seller/index.ts.
  setOrderAttribution: (publicId: string, sellerMemberId: number | null, adminPin: string) =>
    request<{ ok: true }>(`/api/seller/me/orders/${encodeURIComponent(publicId)}/attribution`, {
      method: 'PATCH',
      body: JSON.stringify({ seller_member_id: sellerMemberId, admin_pin: adminPin }),
    }),
  // Modo abierto (team_pin_required=false): asigna directo, sin ningún PIN.
  setOrderAttributionOpen: (publicId: string, sellerMemberId: number | null) =>
    request<{ ok: true }>(`/api/seller/me/orders/${encodeURIComponent(publicId)}/attribution`, {
      method: 'PATCH',
      body: JSON.stringify({ seller_member_id: sellerMemberId }),
    }),
  requestOrderAttribution: (publicId: string, sellerMemberId: number, pin: string) =>
    request<{ ok: true; request_id: number }>(`/api/seller/me/orders/${encodeURIComponent(publicId)}/attribution-request`, {
      method: 'POST',
      body: JSON.stringify({ seller_member_id: sellerMemberId, seller_member_pin: pin }),
    }),
  listAttributionRequests: () => request<PendingAttributionRequest[]>('/api/seller/me/attribution-requests'),
  resolveAttributionRequest: (requestId: number, decision: 'approve' | 'reject', adminPin: string) =>
    request<{ ok: true; approved: boolean }>(`/api/seller/me/attribution-requests/${requestId}`, {
      method: 'PATCH',
      body: JSON.stringify({ decision, admin_pin: adminPin }),
    }),
  members: {
    list: () => request<SellerMember[]>('/api/seller/me/members'),
    stats: () => request<SellerMemberStats[]>('/api/seller/me/members/stats'),
    // pin/adminPin opcionales: en modo abierto (team_pin_required=false) ni se piden.
    // El teléfono, a diferencia del email, siempre se pide.
    create: (name: string, phone: string, pin: string | undefined, adminPin: string | undefined, email?: string) =>
      request<SellerMember>('/api/seller/me/members', { method: 'POST', body: JSON.stringify({ name, phone, pin, email: email || undefined, admin_pin: adminPin }) }),
    update: (id: number, body: { name?: string; is_active?: boolean; pin?: string; email?: string | null; phone?: string; admin_pin?: string; current_pin?: string }) =>
      request<SellerMember>(`/api/seller/me/members/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
    // Borrado real (no desactivar) — solo si nunca tuvo ventas atribuidas, ver backend.
    // adminPin opcional: en modo abierto no se pide.
    delete: (id: number, adminPin?: string) =>
      request<{ ok: true }>(`/api/seller/me/members/${id}`, { method: 'DELETE', body: JSON.stringify({ admin_pin: adminPin }) }),
    // Interno: hay que estar logueado en esta cuenta de vendedor y saber el email
    // exacto que tenemos cargado para esa persona (ver POST /me/members/:id/forgot-pin).
    forgotPin: (id: number, email: string) =>
      request<{ ok: true }>(`/api/seller/me/members/${id}/forgot-pin`, { method: 'POST', body: JSON.stringify({ email }) }),
    // Públicos — completar el reset con el link del email no requiere sesión.
    resetPinPreview: (token: string) =>
      publicRequest<{ member_name: string }>(`/api/seller/members/reset-pin/${encodeURIComponent(token)}`),
    resetPin: (token: string, newPin: string) =>
      publicRequest<{ ok: true }>(`/api/seller/members/reset-pin/${encodeURIComponent(token)}`, {
        method: 'POST', body: JSON.stringify({ new_pin: newPin }),
      }),
  },
  // PIN de administrador — visible como "ADMIN" en Mi equipo. Autogestión con el PIN
  // actual (cambiarlo, cargar/editar el email de contacto); si se pierde del todo y
  // ya tiene email cargado, puede pedir el reset por link (forgotPin/resetPin*) — si
  // no tiene email, eso lo resuelve el equipo desde el panel interno.
  adminPin: {
    get: () => request<SellerAdminPinInfo>('/api/seller/me/admin-pin'),
    update: (body: { pin?: string; email?: string | null; current_pin?: string }) =>
      request<SellerAdminPinInfo>('/api/seller/me/admin-pin', { method: 'PATCH', body: JSON.stringify(body) }),
    forgotPin: (email: string) =>
      request<{ ok: true }>('/api/seller/me/admin-pin/forgot-pin', { method: 'POST', body: JSON.stringify({ email }) }),
    // Públicos — completar el reset con el link del email no requiere sesión.
    resetPinPreview: (token: string) =>
      publicRequest<{ seller_name: string }>(`/api/seller/admin-pin/reset-pin/${encodeURIComponent(token)}`),
    resetPin: (token: string, newPin: string) =>
      publicRequest<{ ok: true }>(`/api/seller/admin-pin/reset-pin/${encodeURIComponent(token)}`, {
        method: 'POST', body: JSON.stringify({ new_pin: newPin }),
      }),
  },
  reduceCash: (publicId: string, body: { adults: number; children: number; transfer_qty: number; infants: number; notify_customer?: boolean; reason?: string; new_date?: string; seller_member_id?: number; seller_member_pin?: string; admin_pin?: string }) =>
    request<{ ok: true; refund_usd: number; refund_ars: number; new_total_usd: number }>(
      `/api/seller/me/orders/${encodeURIComponent(publicId)}/reduce-cash`,
      { method: 'POST', body: JSON.stringify(body) },
    ),
  increaseCash: (publicId: string, body: { adults: number; children: number; infants?: number; new_date?: string; reason?: string; add_transfer?: boolean; transfer_zone?: 'centro' | 'palermo'; transfer_hotel?: string; transfer_room?: string; notify_customer?: boolean; seller_member_id?: number; seller_member_pin?: string; admin_pin?: string }) =>
    // Sin addon_public_id/charge_* cuando fue un traslado incluido activado sin
    // costo (se aplicó directo, no quedó ninguna ampliación pendiente de cobro).
    request<{ addon_public_id: string; charge_usd: number; charge_ars: number; new_total_usd: number } | { new_total_usd: number }>(
      `/api/seller/me/orders/${encodeURIComponent(publicId)}/increase-cash`,
      { method: 'POST', body: JSON.stringify(body) },
    ),
  orderEvents: (publicId: string) =>
    request<Array<{ id: number; event_type: string; payload: Record<string, unknown> | null; created_at: string }>>(
      `/api/seller/me/orders/${encodeURIComponent(publicId)}/events`,
    ),
  orderAddons: (publicId: string) =>
    request<SellerPendingAddon[]>(`/api/seller/me/orders/${encodeURIComponent(publicId)}/addons`),
  collectAddon: (addonPublicId: string, member?: { seller_member_id: number; seller_member_pin: string }) =>
    request<{ ok: true; charge_usd: number; charge_ars: number }>(
      `/api/seller/me/addons/${encodeURIComponent(addonPublicId)}/collect`, { method: 'POST', body: JSON.stringify(member ?? {}) }),
  cancelAddon: (addonPublicId: string, member?: { seller_member_id: number; seller_member_pin: string }) =>
    request<{ ok: true }>(`/api/seller/me/addons/${encodeURIComponent(addonPublicId)}/cancel`, { method: 'POST', body: JSON.stringify(member ?? {}) }),
  reschedule: (publicId: string, body: { new_date: string; reason?: string; notify_customer?: boolean; seller_member_id?: number; seller_member_pin?: string; admin_pin?: string }) =>
    request<{ ok: true; prev_date: string; new_date: string }>(
      `/api/seller/me/orders/${encodeURIComponent(publicId)}/reschedule`,
      { method: 'POST', body: JSON.stringify(body) },
    ),
  updateTransferHotel: (publicId: string, body: { hotel: string; room?: string | null; seller_member_id?: number; seller_member_pin?: string; admin_pin?: string }) =>
    request<{ ok: true; transfer_hotel: string; transfer_room: string | null }>(
      `/api/seller/me/orders/${encodeURIComponent(publicId)}/transfer-hotel`,
      { method: 'POST', body: JSON.stringify(body) },
    ),
  cancelOrder: (publicId: string, reason?: string, member?: { seller_member_id?: number; seller_member_pin?: string; admin_pin?: string }) =>
    request<{ ok: true }>(`/api/seller/me/orders/${encodeURIComponent(publicId)}/cancel`, {
      method: 'POST',
      body: JSON.stringify({ reason: reason ?? null, ...member }),
    }),
  archiveOrder: (publicId: string) =>
    request<{ ok: true }>(`/api/seller/me/orders/${encodeURIComponent(publicId)}/archive`, { method: 'POST' }),
  operationWindows: () =>
    request<{ modify: number | null; cancel: number | null }>('/api/seller/me/operation-windows'),
  settings: () =>
    request<{
      exchange_rate: number | null;
      exchange_rate_mode: 'auto' | 'manual';
      modify_window_hours: number | null;
      cancel_window_hours: number | null;
      same_day_booking_cutoff: string | null;
      auto_archive_enabled: boolean;
      archive_retention_days: number | null;
    }>('/api/seller/me/settings'),
  faq: () => request<{ items: { q_es: string; a_es: string }[]; updated_at: string | null }>('/api/seller/me/faq'),
  archive: {
    list: (params?: { page?: number; limit?: number; status?: string; search?: string; member_id?: number; order?: string; from?: string; to?: string }) => {
      const qs = params
        ? '?' + Object.entries(params).filter(([, v]) => v != null && v !== '').map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`).join('&')
        : '';
      return request<ArchivePage<SellerArchivedOrder>>(`/api/seller/me/orders/archive${qs}`);
    },
    downloadUrl: (params?: { status?: string; search?: string; member_id?: number; from?: string; to?: string }) => {
      const qs = params
        ? '?' + Object.entries(params).filter(([, v]) => v != null && v !== '').map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`).join('&')
        : '';
      return `${API_URL}/api/seller/me/orders/archive/download${qs}`;
    },
    restore: (publicId: string) =>
      request<{ ok: true }>(`/api/seller/me/orders/${encodeURIComponent(publicId)}/restore`, { method: 'POST' }),
  },
  notifications: {
    list: () => request<SellerNotification[]>('/api/seller/me/notifications'),
    markAllRead: () => request<{ updated: number }>('/api/seller/me/notifications/read-all', { method: 'PATCH' }),
    unreadCount: () => request<{ count: number }>('/api/seller/me/notifications/unread-count'),
    delete: (id: number) => request<{ ok: true }>(`/api/seller/me/notifications/${id}`, { method: 'DELETE' }),
  },
  forgotPassword: (email: string) =>
    publicRequest<{ ok: true }>('/api/seller/auth/forgot-password', {
      method: 'POST',
      body: JSON.stringify({ email }),
    }),
  branding: {
    uploadSign: (filename: string, contentType: string) =>
      request<{ upload_url: string; token: string; path: string; public_url: string }>(
        '/api/seller/me/branding/upload-sign',
        { method: 'POST', body: JSON.stringify({ filename, content_type: contentType }) },
      ),
    update: (body: { logo_url: string | null; tagline: string; public_phone: string }) =>
      request<{ ok: true }>('/api/seller/me/branding', { method: 'PATCH', body: JSON.stringify(body) }),
  },
  qrBlob: async (size = 400): Promise<Blob> => {
    const token = await getValidToken();
    const res = await doFetch(`/api/seller/me/qr?size=${size}`, token);
    if (!res.ok) throw new SellerApiError(res.status, `QR fetch failed: ${res.status}`);
    return res.blob();
  },
};
