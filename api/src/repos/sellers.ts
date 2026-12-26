import { pool } from '../db.js';
import { getArchiveRetentionDays } from '../services/settings.js';
import { generateAlias, isValidAlias, normalizeAlias } from '../services/sellerAliasLogic.js';

export interface SellerInput {
  code: string;
  /** Alias `palabra.palabra`. Si no se manda al crear, la base asigna uno sola (trigger de la migración 077). */
  alias?: string;
  name: string;
  contact_email?: string | null;
  contact_phone?: string | null;
  kind?: string | null;
  // Ya no es la fuente de verdad de la comisión (ver services/commission.ts) -- se
  // mantiene la columna por compat/histórico, pero ya no la edita el admin.
  commission_percent?: number;
  notes?: string | null;
  is_active?: boolean;
  is_house?: boolean;
  welcome_mode?: 'neutro' | 'hotel' | 'conserje';
  public_name?: string | null;
}

export interface SellerWithStats {
  id: number;
  code: string;
  alias: string;
  name: string;
  contact_email: string | null;
  contact_phone: string | null;
  kind: string | null;
  commission_percent: string;            // numeric viene como string
  notes: string | null;
  is_active: boolean;
  is_permanent: boolean;                 // puede cobrar en efectivo (vendedor permanente)
  card_enabled: boolean;                 // puede cobrar con Mercado Pago/Pix -- lo prende/apaga SOLO el admin de la plataforma
  is_house: boolean;                     // cuenta propia de la agencia (no es afiliado externo)
  has_admin_pin: boolean;                // tiene PIN de administrador cargado (gestión de sub-vendedores)
  landing_customization_enabled: boolean; // puede personalizar su landing (logo/lema/teléfono)
  team_enabled: boolean;                 // "Mi equipo" (sub-vendedores) habilitado por el admin
  team_pin_required: boolean;            // si el equipo opera con PIN (true) o en modo abierto sin PIN (false)
  welcome_mode: 'neutro' | 'hotel' | 'conserje'; // qué ve el pasajero al escanear el QR (migr. 088)
  public_name: string | null;            // único nombre visible al pasajero
  whatsapp_button_enabled: boolean;      // botón flotante de WhatsApp en su portal -- solo para recomendadores estables
  created_at: string;
  last_seen_at: string | null;           // última vez que usó el portal (migr. 080); NULL = nunca o sin datos
  // stats agregados
  orders_total: number;                  // todas las órdenes atribuidas
  orders_paid: number;                   // órdenes en estado 'paid'
  revenue_paid_usd: number;              // suma total_usd de órdenes pagadas atribuidas
  revenue_paid_ars: number;
  commission_paid_usd: number;           // comisión acumulada de órdenes pagadas (ambos métodos)
  commission_paid_ars: number;
  // MP: comisión que NOSOTROS le debemos al vendedor y todavía no liquidamos (paid_to_seller_at NULL)
  commission_pending_payment_usd: number;
  commission_pending_payment_ars: number;
  // Efectivo: neto que el VENDEDOR nos debe liquidar y todavía no rindió (net_settled_at NULL)
  net_pending_settlement_usd: number;
  net_pending_settlement_ars: number;
}

export async function listSellersWithStats(): Promise<SellerWithStats[]> {
  const { rows } = await pool.query<SellerWithStats>(
    `SELECT
       s.id, s.code, s.alias, s.name, s.contact_email, s.contact_phone, s.kind,
       s.commission_percent::text AS commission_percent,
       s.notes, s.is_active, s.is_permanent, s.card_enabled, s.is_house, (s.admin_pin_hash IS NOT NULL) AS has_admin_pin,
       s.landing_customization_enabled, s.team_enabled, s.team_pin_required,
       s.whatsapp_button_enabled, s.welcome_mode, s.public_name, s.created_at, s.last_seen_at,
       COALESCE(stats.orders_total, 0)::int AS orders_total,
       COALESCE(stats.orders_paid, 0)::int AS orders_paid,
       COALESCE(stats.revenue_paid_usd, 0)::float AS revenue_paid_usd,
       COALESCE(stats.revenue_paid_ars, 0)::float AS revenue_paid_ars,
       COALESCE(stats.commission_paid_usd, 0)::float AS commission_paid_usd,
       COALESCE(stats.commission_paid_ars, 0)::float AS commission_paid_ars,
       COALESCE(stats.commission_pending_payment_usd, 0)::float AS commission_pending_payment_usd,
       COALESCE(stats.commission_pending_payment_ars, 0)::float AS commission_pending_payment_ars,
       COALESCE(stats.net_pending_settlement_usd, 0)::float AS net_pending_settlement_usd,
       COALESCE(stats.net_pending_settlement_ars, 0)::float AS net_pending_settlement_ars
       FROM sellers s
       LEFT JOIN LATERAL (
         SELECT
           COUNT(*) FILTER (WHERE o.id IS NOT NULL) AS orders_total,
           COUNT(*) FILTER (WHERE o.status = 'paid') AS orders_paid,
           -- Facturación y comisión: SOLO online (tarjeta y PIX: nosotros cobramos y le liquidamos). En efectivo el vendedor cobra el
           -- monto que decide y no lo trazamos; su aporte al negocio se mide por el neto
           -- (net_pending_settlement, abajo), no por venta/comisión.
           SUM(o.total_usd) FILTER (WHERE o.status = 'paid' AND o.payment_method IN ('mercadopago', 'pix')) AS revenue_paid_usd,
           SUM(o.total_ars) FILTER (WHERE o.status = 'paid' AND o.payment_method IN ('mercadopago', 'pix')) AS revenue_paid_ars,
           SUM(a.commission_amount_usd) FILTER (WHERE o.status = 'paid' AND o.payment_method IN ('mercadopago', 'pix')) AS commission_paid_usd,
           SUM(a.commission_amount_ars) FILTER (WHERE o.status = 'paid' AND o.payment_method IN ('mercadopago', 'pix')) AS commission_paid_ars,
           -- MP: lo que le debemos liquidar al vendedor (comisión pendiente)
           SUM(a.commission_amount_usd) FILTER (
             WHERE o.status = 'paid' AND o.payment_method IN ('mercadopago', 'pix') AND a.paid_to_seller_at IS NULL
           ) AS commission_pending_payment_usd,
           SUM(a.commission_amount_ars) FILTER (
             WHERE o.status = 'paid' AND o.payment_method IN ('mercadopago', 'pix') AND a.paid_to_seller_at IS NULL
           ) AS commission_pending_payment_ars,
           -- Efectivo: neto que el vendedor nos debe rendir (pendiente)
           SUM(COALESCE(a.net_total_usd_snapshot, o.total_usd - a.commission_amount_usd)) FILTER (
             WHERE o.status = 'paid' AND o.payment_method = 'cash' AND a.net_settled_at IS NULL
           ) AS net_pending_settlement_usd,
           SUM(COALESCE(a.net_total_usd_snapshot * o.exchange_rate_used, o.total_ars - a.commission_amount_ars)) FILTER (
             WHERE o.status = 'paid' AND o.payment_method = 'cash' AND a.net_settled_at IS NULL
           ) AS net_pending_settlement_ars
           FROM order_attributions a
           JOIN orders o ON o.id = a.order_id
          WHERE a.seller_id = s.id
       ) stats ON TRUE
      ORDER BY s.is_active DESC, s.name`,
  );
  return rows;
}

export async function getSeller(id: number) {
  const { rows } = await pool.query(
    `SELECT * FROM sellers WHERE id = $1 LIMIT 1`,
    [id],
  );
  const row = rows[0];
  if (!row) return null;
  // Nunca devolver el hash del PIN admin al front — solo si está configurado o no.
  row.has_admin_pin = Boolean(row.admin_pin_hash);
  delete row.admin_pin_hash;
  return row;
}

export async function createSeller(input: SellerInput): Promise<number> {
  const { rows } = await pool.query<{ id: number }>(
    `INSERT INTO sellers (code, alias, name, contact_email, contact_phone, kind, commission_percent, notes, is_active, is_house, welcome_mode, public_name)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
     RETURNING id`,
    [
      input.code, input.alias ?? null, input.name,
      input.contact_email ?? null, input.contact_phone ?? null,
      input.kind ?? null, input.commission_percent ?? 10,
      input.notes ?? null, input.is_active ?? true, input.is_house ?? false,
      input.welcome_mode ?? 'neutro', input.public_name ?? null,
    ],
  );
  return rows[0].id;
}

export async function updateSeller(id: number, input: Partial<SellerInput>): Promise<boolean> {
  const fields = Object.keys(input);
  if (fields.length === 0) return true;
  const sets = fields.map((f, i) => `${f} = $${i + 1}`).join(', ');
  const values = fields.map((f) => (input as Record<string, unknown>)[f]);
  const result = await pool.query(
    `UPDATE sellers SET ${sets}, updated_at = NOW() WHERE id = $${fields.length + 1}`,
    [...values, id],
  );
  return (result.rowCount ?? 0) > 0;
}

export async function deactivateSeller(id: number): Promise<boolean> {
  const result = await pool.query(
    `UPDATE sellers SET is_active = FALSE, updated_at = NOW() WHERE id = $1`,
    [id],
  );
  return (result.rowCount ?? 0) > 0;
}

/**
 * Elimina permanentemente un vendedor.
 * Devuelve el supabase_user_id si tenía cuenta (para que la ruta lo borre de Supabase Auth).
 *
 * Si tiene ventas asociadas y `force` es false, lanza un error HAS_ORDERS (con el conteo)
 * para que el front pueda pedir confirmación reforzada.
 * Con `force: true`, borra también TODAS las órdenes que trajo el vendedor (decisión de
 * negocio): al eliminar las órdenes, el ON DELETE CASCADE limpia order_items y
 * order_attributions, y los payment_events quedan con order_id = NULL. Todo en una
 * transacción para no dejar el vendedor sin sus ventas (o viceversa) ante un fallo parcial.
 */
export async function deleteSeller(
  id: number,
  opts: { force?: boolean } = {},
): Promise<{ deleted: boolean; supabase_user_id: string | null; deleted_orders: number }> {
  const { rows: check } = await pool.query<{ cnt: string }>(
    `SELECT COUNT(*) AS cnt FROM order_attributions WHERE seller_id = $1`,
    [id],
  );
  const orderCount = parseInt(check[0].cnt, 10);
  if (orderCount > 0 && !opts.force) {
    const err = new Error(
      `El recomendador tiene ${orderCount} venta(s) asociada(s): no se puede borrar. Desactivalo: sus ventas, liquidaciones y QR se conservan. Si son ventas de prueba, borralas primero desde la pestaña Órdenes de este recomendador (ahí también aparecen las archivadas) y después podés borrar al recomendador.`,
    );
    (err as Error & { code: string; orderCount: number }).code = 'HAS_ORDERS';
    (err as Error & { code: string; orderCount: number }).orderCount = orderCount;
    throw err;
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    let deletedOrders = 0;
    if (orderCount > 0) {
      const del = await client.query(
        `DELETE FROM orders
          WHERE id IN (SELECT order_id FROM order_attributions WHERE seller_id = $1)`,
        [id],
      );
      deletedOrders = del.rowCount ?? 0;
    }

    const { rows } = await client.query<{ supabase_user_id: string | null }>(
      `DELETE FROM sellers WHERE id = $1 RETURNING supabase_user_id`,
      [id],
    );

    await client.query('COMMIT');

    if (rows.length === 0) return { deleted: false, supabase_user_id: null, deleted_orders: 0 };
    return { deleted: true, supabase_user_id: rows[0].supabase_user_id, deleted_orders: deletedOrders };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export interface SellerOrder {
  order_id: number;
  public_id: string;
  order_number: number;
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
  created_at: string;
  utm_source: string | null;
  payment_method: string;
  mp_init_point: string | null;
  // Trazabilidad de modificaciones
  was_reduced: boolean;
  has_paid_addon: boolean;
  restored_at: string | null;
  // Sub-vendedor (ej. conserje) atribuido dentro de mi equipo, si se marcó alguno
  seller_member_id: number | null;
  seller_member_name: string | null;
  // Reclamo de atribución pendiente de aprobar (ver order_attribution_requests) —
  // solo tiene sentido cuando seller_member_id todavía es null.
  pending_attribution_request_id: number | null;
  pending_attribution_member_name: string | null;
}

export async function listSellerOrders(
  sellerId: number,
  opts?: {
    status?: string; settlement?: 'pending' | 'settled'; hideAutoArchived?: boolean;
    // Filtros rápidos de "Mis Órdenes" ("Cobradas"/"Rendidas") -- a diferencia de
    // `settlement` (que mezcla cash+MP, pensado para la vista de liquidaciones del
    // admin), estos dos son puntualmente sobre efectivo, que es lo único que el
    // portal del vendedor deriva como "Cobrada"/"Rendida" (ver derivedStatus en
    // SellerOrders.tsx) -- MP ahí siempre es simplemente "Pagada".
    cashSettlement?: 'collected' | 'settled';
  },
): Promise<SellerOrder[]> {
  const params: unknown[] = [sellerId];
  let statusFilter = '';
  if (opts?.status) {
    params.push(opts.status);
    statusFilter = ` AND o.status = $${params.length}`;
  }
  // Lo que falta liquidar o rendir se lista aunque la orden esté archivada: los totales la siguen sumando y, si no, no
  // había forma de saldarla.
  // Liquidación: MP se salda vía paid_to_seller_at, efectivo vía net_settled_at.
  let settlementFilter = '';
  if (opts?.settlement === 'pending') {
    settlementFilter = ` AND o.status = 'paid' AND (
      (o.payment_method = 'cash' AND a.net_settled_at IS NULL)
      OR (o.payment_method != 'cash' AND a.paid_to_seller_at IS NULL)
    )`;
  } else if (opts?.settlement === 'settled') {
    settlementFilter = ` AND o.status = 'paid' AND (
      (o.payment_method = 'cash' AND a.net_settled_at IS NOT NULL)
      OR (o.payment_method != 'cash' AND a.paid_to_seller_at IS NOT NULL)
    )`;
  } else if (opts?.cashSettlement === 'collected') {
    settlementFilter = ` AND o.status = 'paid' AND o.payment_method = 'cash' AND a.net_settled_at IS NULL`;
  } else if (opts?.cashSettlement === 'settled') {
    settlementFilter = ` AND o.status = 'paid' AND o.payment_method = 'cash' AND a.net_settled_at IS NOT NULL`;
  }
  // Canceladas/reintegradas/vencidas/fallidas: se ocultan de "Mis Órdenes" recién
  // después de archive_retention_days (el mismo número configurable que gobierna el
  // archivado general), no al instante. Antes esto era incondicional e ignoraba esa
  // configuración por completo. Si el archivado automático está desactivado (null),
  // se mantiene el comportamiento previo (ocultar de inmediato). Si el vendedor
  // restauró una a propósito (restored_at) se ve igual aunque sea vieja -- si no,
  // el restore de una orden terminal más vieja que la ventana no serviría de nada
  // (volvería a ocultarse sola en la próxima carga).
  const retentionDays = await getArchiveRetentionDays();
  let terminalStatusFilter = ` AND (o.status NOT IN ('cancelled', 'refunded', 'expired', 'failed') OR o.restored_at IS NOT NULL)`;
  if (retentionDays != null) {
    params.push(retentionDays);
    terminalStatusFilter = ` AND (
      o.status NOT IN ('cancelled', 'refunded', 'expired', 'failed')
      OR o.restored_at IS NOT NULL
      OR COALESCE(o.cancelled_at, o.refunded_at, o.updated_at) >= NOW() - make_interval(days => $${params.length})
    )`;
  }
  // "Mis Órdenes" muestra una orden en efectivo rendida (net_settled_at) con su
  // estado "Rendida" -- ya NO desaparece al instante, para que el vendedor vea la
  // confirmación ahí mismo sin tener que ir a buscarla al Archivo. Se oculta recién
  // después de la misma ventana configurable que rige el resto (archiveStaleOrders
  // la archiva de verdad -- columna archived_at -- pasado ese plazo), salvo que el
  // archivado automático esté desactivado (retentionDays null): ahí sí se sigue
  // ocultando al toque, mismo criterio que el resto de esta función.
  let autoArchivedFilter = '';
  if (opts?.hideAutoArchived) {
    if (retentionDays == null) {
      autoArchivedFilter = ` AND (a.net_settled_at IS NULL OR o.restored_at IS NOT NULL)`;
    } else {
      params.push(retentionDays);
      autoArchivedFilter = ` AND (
        a.net_settled_at IS NULL
        OR o.restored_at IS NOT NULL
        OR a.net_settled_at >= NOW() - make_interval(days => $${params.length})
      )`;
    }
  }
  const { rows } = await pool.query<SellerOrder>(
    `SELECT
       o.id AS order_id, o.public_id, o.order_number, o.status::text AS status,
       o.customer_name, o.customer_email, o.customer_phone, o.customer_nationality,
       oi.adults, oi.children,
       o.total_usd::float AS total_usd,
       o.total_ars::float AS total_ars,
       o.exchange_rate_used::float AS exchange_rate_used,
       oi.unit_price_adult_usd::float AS unit_price_adult_usd,
       oi.unit_price_child_usd::float AS unit_price_child_usd,
       oi.subtotal_usd::float AS subtotal_usd,
       oi.transfer_qty, oi.transfer_hotel, oi.transfer_room,
       oi.infants, oi.infant_transfer_usd::float AS infant_transfer_usd,
       po.transfer_mode, po.transfer_price_usd::float AS transfer_price_usd,
       po.transfer_price_usd_palermo::float AS transfer_price_usd_palermo,
       to_char(oi.service_date, 'YYYY-MM-DD') AS service_date,
       oi.option_id,
       oi.product_name_snapshot AS product_name,
       oi.option_name_snapshot AS option_name,
       a.commission_amount_usd::float AS commission_amount_usd,
       a.commission_amount_ars::float AS commission_amount_ars,
       a.net_total_usd_snapshot::float AS net_total_usd,
       a.commission_percent_snapshot::float AS commission_percent_snapshot,
       a.paid_to_seller_at, a.net_settled_at, o.cash_collected_at, o.cash_collected_currency, o.created_at,
       o.utm_source, o.payment_method, o.mp_init_point, o.restored_at,
       COALESCE(o.refunded_amount_ars, 0) > 0 AS was_reduced,
       EXISTS (
         SELECT 1 FROM order_addons ad WHERE ad.order_id = o.id AND ad.status = 'paid'
       ) AS has_paid_addon,
       a.seller_member_id, m.name AS seller_member_name,
       r.id AS pending_attribution_request_id, rm.name AS pending_attribution_member_name
       FROM order_attributions a
       JOIN orders o ON o.id = a.order_id
       LEFT JOIN order_items oi ON oi.order_id = o.id
       LEFT JOIN product_options po ON po.id = oi.option_id
       LEFT JOIN seller_members m ON m.id = a.seller_member_id
       LEFT JOIN order_attribution_requests r ON r.order_id = o.id AND r.status = 'pending'
       LEFT JOIN seller_members rm ON rm.id = r.seller_member_id
      WHERE a.seller_id = $1
        ${opts?.settlement === 'pending' ? '' : 'AND o.archived_at IS NULL'}
        ${terminalStatusFilter}
        ${statusFilter}${settlementFilter}${autoArchivedFilter}
      ORDER BY o.created_at DESC`,
    params,
  );
  return rows;
}

/** Resultado de una liquidación: SOLO las órdenes que esta operación marcó (no las que ya estaban). */
export interface SettlementResult {
  count: number;
  orderIds: number[];
  totalUsd: number;
  totalArs: number;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Online (tarjeta y PIX): marca como liquidada (pagada al vendedor) la comisión de las
 * órdenes indicadas. Solo afecta órdenes online, pagadas y no marcadas todavía.
 * Antes solo aceptaba 'mercadopago': la comisión de PIX se calculaba pero no se podía liquidar.
 * Los totales salen de RETURNING: antes se sumaban todas las órdenes pedidas, incluso las que ya
 * estaban liquidadas, y el email al vendedor podía informar un monto de más.
 */
export async function markCommissionsPaid(sellerId: number, orderIds: number[]): Promise<SettlementResult> {
  if (orderIds.length === 0) return { count: 0, orderIds: [], totalUsd: 0, totalArs: 0 };
  const { rows } = await pool.query<{ order_id: number; usd: number; ars: number }>(
    `UPDATE order_attributions
        SET paid_to_seller_at = NOW()
      WHERE seller_id = $1
        AND order_id = ANY($2::int[])
        AND paid_to_seller_at IS NULL
        AND EXISTS (
          SELECT 1 FROM orders o
           WHERE o.id = order_attributions.order_id
             AND o.status = 'paid'
             AND o.payment_method IN ('mercadopago', 'pix')
        )
      RETURNING order_id, commission_amount_usd::float AS usd, commission_amount_ars::float AS ars`,
    [sellerId, orderIds],
  );
  return {
    count: rows.length,
    orderIds: rows.map((r) => r.order_id),
    totalUsd: round2(rows.reduce((s, r) => s + (r.usd ?? 0), 0)),
    totalArs: round2(rows.reduce((s, r) => s + (r.ars ?? 0), 0)),
  };
}

/**
 * Órdenes (código corto) que no se pueden rendir todavía porque tienen una ampliación sin cobrar:
 * si se rendían, al cobrarla después subía el neto de una orden ya saldada y nadie lo reclamaba.
 */
export async function ordersWithPendingAddon(sellerId: number, orderIds: number[]): Promise<string[]> {
  const { rows } = await pool.query<{ codigo: string }>(
    `SELECT '#' || o.order_number AS codigo
       FROM order_attributions a
       JOIN orders o ON o.id = a.order_id
      WHERE a.seller_id = $1 AND a.order_id = ANY($2::int[]) AND o.payment_method = 'cash'
        AND EXISTS (SELECT 1 FROM order_addons ad WHERE ad.order_id = o.id AND ad.status = 'pending')
      ORDER BY o.id`,
    [sellerId, orderIds],
  );
  return rows.map((r) => r.codigo);
}

/**
 * Efectivo: marca como rendido el neto que el vendedor nos debía liquidar.
 * Solo afecta órdenes en efectivo, pagadas (cobradas) y no marcadas todavía.
 * El neto en ARS usa la misma fórmula que los paneles: neto × dólar de la orden o, si la
 * opción no tenía neto, total − comisión.
 */
export async function markNetSettled(sellerId: number, orderIds: number[]): Promise<SettlementResult> {
  if (orderIds.length === 0) return { count: 0, orderIds: [], totalUsd: 0, totalArs: 0 };
  const { rows } = await pool.query<{ order_id: number; usd: number; ars: number }>(
    `UPDATE order_attributions a
        SET net_settled_at = NOW()
       FROM orders o
      WHERE o.id = a.order_id
        AND a.seller_id = $1
        AND a.order_id = ANY($2::int[])
        AND a.net_settled_at IS NULL
        AND o.status = 'paid'
        AND o.payment_method = 'cash'
        AND NOT EXISTS (SELECT 1 FROM order_addons ad WHERE ad.order_id = o.id AND ad.status = 'pending')
      RETURNING a.order_id,
                COALESCE(a.net_total_usd_snapshot, o.total_usd - a.commission_amount_usd)::float AS usd,
                COALESCE(a.net_total_usd_snapshot * o.exchange_rate_used, o.total_ars - a.commission_amount_ars)::float AS ars`,
    [sellerId, orderIds],
  );
  return {
    count: rows.length,
    orderIds: rows.map((r) => r.order_id),
    totalUsd: round2(rows.reduce((s, r) => s + (r.usd ?? 0), 0)),
    totalArs: round2(rows.reduce((s, r) => s + (r.ars ?? 0), 0)),
  };
}

/** Alias libre al azar. Se traen los existentes de una vez: son pocos (cientos) y evita un viaje por intento. */
export async function generateFreeSellerAlias(): Promise<string> {
  const { rows } = await pool.query<{ alias: string }>(`SELECT alias FROM sellers UNION SELECT alias FROM seller_alias_history`);
  const taken = new Set(rows.map((r) => r.alias));
  return generateAlias((a) => taken.has(a));
}

/**
 * Traduce lo que trae un link o un QR (alias, o el código viejo) al código del recomendador ACTIVO. Es el único dato que
 * devuelve: el código ya es público (va en el QR) y todo el circuito de ventas sigue funcionando con él.
 */
export async function resolveSellerRef(token: string): Promise<string | null> {
  const alias = normalizeAlias(token);
  // También valen los alias anteriores (seller_alias_history): un link o un flyer con un alias viejo no deja de andar.
  const { rows } = await pool.query<{ code: string }>(
    `SELECT s.code FROM sellers s
      WHERE s.is_active = TRUE
        AND (s.alias = $1 OR s.code = $2 OR s.id = (SELECT seller_id FROM seller_alias_history WHERE alias = $1))
      ORDER BY (s.alias = $1) DESC, (s.code = $2) DESC LIMIT 1`,
    [isValidAlias(alias) ? alias : '', token],
  );
  return rows[0]?.code ?? null;
}
