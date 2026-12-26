// Los datos del negocio que el asistente puede consultar (lista blanca de `consultar_datos`).
//
// Está TODO lo que el admin ve en el panel. Quedan afuera a propósito, y no hay que agregarlos: PINs y
// sus hashes, tokens de acciones y de recuperación, identificadores de login, documentos de clientes,
// links y códigos de pago, y los avisos crudos de los proveedores de pago. Lo controla dataQuery.test.ts.
// Si agregás una columna, corré el escenario `asistente` (el typecheck no valida SQL).
import type { Dataset } from './dataQuery.js';

const ONLINE = `o.payment_method IN ('mercadopago', 'pix')`;

// Lista blanca de ajustes: si mañana se guarda algo sensible en settings, no queda expuesto solo.
const CLAVES_CONFIGURACION = [
  'exchange_rate_usd_ars', 'seller_kind_base_commission', 'same_day_booking_cutoff', 'booking_horizon_months',
  'modify_window', 'cancel_window', 'archive_retention_days', 'maintenance_mode', 'support_whatsapp',
  'email_contacts', 'about_page', 'faq_page', 'faq_seller_page', 'terms_page',
];

export const DATASETS: Record<string, Dataset> = {
  recomendadores: {
    descripcion: 'Todos los recomendadores, con sus permisos, contacto y saldos (mismas cuentas que el panel). "Online" es tarjeta y PIX. ultima_conexion: última vez que usó su portal (vacío = nunca entró o es anterior al 12/12/2026).',
    from: `sellers s
      LEFT JOIN LATERAL (
        SELECT COUNT(*) FILTER (WHERE o.status = 'paid') AS ventas_pagadas,
               SUM(o.total_usd) FILTER (WHERE o.status = 'paid' AND ${ONLINE}) AS facturacion_usd,
               SUM(o.total_ars) FILTER (WHERE o.status = 'paid' AND ${ONLINE}) AS facturacion_ars,
               SUM(a.commission_amount_usd) FILTER (WHERE o.status = 'paid' AND ${ONLINE}) AS comision_usd,
               SUM(a.commission_amount_ars) FILTER (WHERE o.status = 'paid' AND ${ONLINE}) AS comision_ars,
               SUM(a.commission_amount_usd) FILTER (WHERE o.status = 'paid' AND ${ONLINE} AND a.paid_to_seller_at IS NULL) AS pendiente_usd,
               SUM(a.commission_amount_ars) FILTER (WHERE o.status = 'paid' AND ${ONLINE} AND a.paid_to_seller_at IS NULL) AS pendiente_ars,
               SUM(COALESCE(a.net_total_usd_snapshot, o.total_usd - a.commission_amount_usd))
                 FILTER (WHERE o.status = 'paid' AND o.payment_method = 'cash' AND a.net_settled_at IS NULL) AS neto_usd,
               SUM(COALESCE(a.net_total_usd_snapshot * o.exchange_rate_used, o.total_ars - a.commission_amount_ars))
                 FILTER (WHERE o.status = 'paid' AND o.payment_method = 'cash' AND a.net_settled_at IS NULL) AS neto_ars,
               MAX(o.created_at) AS ultima_venta,
               MAX(a.paid_to_seller_at) AS ultima_liquidacion
          FROM order_attributions a JOIN orders o ON o.id = a.order_id
         WHERE a.seller_id = s.id
      ) st ON TRUE`,
    columnas: {
      codigo: ['s.code', 'texto'], nombre: ['s.name', 'texto'], alias: ['s.alias', 'texto'], perfil: ['s.kind', 'texto'],
      enlace: [`'/admin/sellers/' || s.id`, 'texto'],
      activo: ['s.is_active', 'si_no'], de_la_casa: ['s.is_house', 'si_no'],
      puede_cobrar_efectivo: ['s.is_permanent', 'si_no'], tarjeta_habilitada: ['s.card_enabled', 'si_no'],
      equipo_habilitado: ['s.team_enabled', 'si_no'], pin_equipo_obligatorio: ['s.team_pin_required', 'si_no'],
      personaliza_landing: ['s.landing_customization_enabled', 'si_no'], presentacion_pasajero: ['s.welcome_mode', 'texto'], nombre_visible_pasajero: ['s.public_name', 'texto'], boton_whatsapp: ['s.whatsapp_button_enabled', 'si_no'],
      email: ['s.contact_email', 'texto'], telefono: ['s.contact_phone', 'texto'], telefono_publico: ['s.public_phone', 'texto'],
      email_admin_equipo: ['s.admin_pin_email', 'texto'], notas: ['s.notes', 'texto'], creado: ['s.created_at', 'momento'], ultima_conexion: ['s.last_seen_at', 'momento'],
      ventas_pagadas: ['COALESCE(st.ventas_pagadas, 0)', 'numero'],
      facturacion_online_usd: ['COALESCE(st.facturacion_usd, 0)', 'numero'],
      facturacion_online_ars: ['COALESCE(st.facturacion_ars, 0)', 'numero'],
      comision_online_total_usd: ['COALESCE(st.comision_usd, 0)', 'numero'],
      comision_online_total_ars: ['COALESCE(st.comision_ars, 0)', 'numero'],
      comision_online_pendiente_usd: ['COALESCE(st.pendiente_usd, 0)', 'numero'],
      comision_online_pendiente_ars: ['COALESCE(st.pendiente_ars, 0)', 'numero'],
      neto_efectivo_por_rendir_usd: ['COALESCE(st.neto_usd, 0)', 'numero'],
      neto_efectivo_por_rendir_ars: ['COALESCE(st.neto_ars, 0)', 'numero'],
      ultima_venta: ['st.ultima_venta', 'momento'], ultima_liquidacion: ['st.ultima_liquidacion', 'momento'],
    },
    porDefecto: ['codigo', 'nombre', 'perfil', 'activo', 'puede_cobrar_efectivo', 'tarjeta_habilitada', 'ventas_pagadas', 'enlace'],
    orden: { columna: 'nombre' },
  },
  equipo: {
    descripcion: 'Personas del equipo de cada recomendador (venden con PIN).',
    from: 'seller_members m JOIN sellers s ON s.id = m.seller_id',
    columnas: {
      recomendador_codigo: ['s.code', 'texto'], recomendador: ['s.name', 'texto'], nombre: ['m.name', 'texto'],
      email: ['m.email', 'texto'], telefono: ['m.phone', 'texto'], activo: ['m.is_active', 'si_no'], creado: ['m.created_at', 'momento'],
    },
    porDefecto: ['recomendador_codigo', 'recomendador', 'nombre', 'activo'],
    orden: { columna: 'recomendador' },
  },
  ordenes: {
    descripcion: 'Todas las órdenes con cliente, servicio, montos, recomendador, comisión y liquidación. estado: pending, paid, failed, cancelled, refunded, expired. medio: mercadopago (tarjeta), pix, cash (efectivo). Para sumar plata cobrada filtrá estado = paid. Para estadísticas por día o por mes agrupá por dia_creada, mes_creada o mes_servicio.',
    from: `orders o
      LEFT JOIN LATERAL (SELECT * FROM order_items i WHERE i.order_id = o.id ORDER BY i.id LIMIT 1) oi ON TRUE
      LEFT JOIN order_attributions a ON a.order_id = o.id
      LEFT JOIN sellers s ON s.id = a.seller_id
      LEFT JOIN seller_members m ON m.id = a.seller_member_id`,
    columnas: {
      numero: ['o.order_number', 'numero'], codigo: ['LEFT(o.public_id::text, 8)', 'texto'], estado: ['o.status', 'texto'], medio: ['o.payment_method', 'texto'], pasarela_tarjeta: ['o.card_provider', 'texto'],
      enlace: [`'/admin/orders/' || o.public_id`, 'texto'],
      cliente: ['o.customer_name', 'texto'], email: ['o.customer_email', 'texto'], telefono: ['o.customer_phone', 'texto'],
      nacionalidad: ['o.customer_nationality', 'texto'],
      casa: ['oi.product_name_snapshot', 'texto'], servicio: ['oi.option_name_snapshot', 'texto'], fecha_servicio: ['oi.service_date', 'fecha'],
      adultos: ['oi.adults', 'numero'], menores: ['oi.children', 'numero'], infantes: ['oi.infants', 'numero'],
      con_traslado: ['oi.transfer_qty', 'numero'], hotel: ['oi.transfer_hotel', 'texto'], habitacion: ['oi.transfer_room', 'texto'],
      total_usd: ['o.total_usd', 'numero'], total_ars: ['o.total_ars', 'numero'], dolar_usado: ['o.exchange_rate_used', 'numero'],
      reintegrado_usd: ['COALESCE(o.refunded_amount_usd, 0)', 'numero'], reintegrado_ars: ['COALESCE(o.refunded_amount_ars, 0)', 'numero'],
      recomendador_codigo: ['s.code', 'texto'], recomendador: ['s.name', 'texto'], atendido_por: ['m.name', 'texto'],
      comision_pct: ['a.commission_percent_snapshot', 'numero'], comision_usd: ['a.commission_amount_usd', 'numero'],
      comision_ars: ['a.commission_amount_ars', 'numero'], neto_usd: ['a.net_total_usd_snapshot', 'numero'],
      comision_liquidada: ['a.paid_to_seller_at', 'momento'], neto_rendido: ['a.net_settled_at', 'momento'],
      estado_pago: ['o.mp_payment_status', 'texto'], metodo_del_pago: ['o.mp_payment_method', 'texto'],
      moneda_cobrada_efectivo: ['o.cash_collected_currency', 'texto'],
      // Para estadísticas: agrupar por día o por mes (hora de Buenos Aires).
      dia_creada: [`(o.created_at AT TIME ZONE 'America/Argentina/Buenos_Aires')::date`, 'fecha'],
      mes_creada: [`to_char(o.created_at AT TIME ZONE 'America/Argentina/Buenos_Aires', 'YYYY-MM')`, 'texto'],
      mes_servicio: [`to_char(oi.service_date, 'YYYY-MM')`, 'texto'],
      creada: ['o.created_at', 'momento'], pagada: ['o.paid_at', 'momento'], efectivo_cobrado: ['o.cash_collected_at', 'momento'],
      cancelada: ['o.cancelled_at', 'momento'], reintegrada: ['o.refunded_at', 'momento'], cancelada_por: ['o.cancelled_by', 'texto'],
      motivo_cancelacion: ['o.cancel_reason', 'texto'], notas_internas: ['o.internal_notes', 'texto'], origen: ['o.utm_source', 'texto'],
      archivada: ['o.archived_at', 'momento'], pagada_con_cupo_vencido: ['o.hold_expired_before_payment', 'si_no'],
    },
    porDefecto: ['codigo', 'estado', 'medio', 'cliente', 'casa', 'servicio', 'fecha_servicio', 'adultos', 'menores', 'total_usd', 'recomendador_codigo', 'creada', 'enlace'],
    orden: { columna: 'creada', descendente: true },
  },
  ampliaciones: {
    descripcion: 'Ampliaciones de reservas (sumar pasajeros o traslado). estado: pending, paid, expired, cancelled.',
    from: 'order_addons ad JOIN orders o ON o.id = ad.order_id',
    columnas: {
      orden: [`'#' || o.order_number`, 'texto'], estado: ['ad.status', 'texto'], medio: ['ad.payment_method', 'texto'],
      cliente: ['o.customer_name', 'texto'], fecha_servicio: ['ad.service_date', 'fecha'],
      adultos_extra: ['ad.extra_adults', 'numero'], menores_extra: ['ad.extra_children', 'numero'], infantes_extra: ['ad.extra_infants', 'numero'],
      agrega_traslado: ['ad.add_transfer', 'si_no'], cargo_usd: ['ad.charge_usd', 'numero'], cargo_ars: ['ad.charge_ars', 'numero'],
      creada: ['ad.created_at', 'momento'], pagada: ['ad.paid_at', 'momento'],
    },
    porDefecto: ['orden', 'estado', 'medio', 'cliente', 'fecha_servicio', 'adultos_extra', 'menores_extra', 'cargo_usd', 'creada'],
    orden: { columna: 'creada', descendente: true },
  },
  cupos_en_espera: {
    descripcion: 'Reservas temporales de clientes pagando con tarjeta o PIX (todavía no son órdenes). vigente = ocupa cupo ahora.',
    from: 'checkout_holds h JOIN product_options po ON po.id = h.option_id JOIN products p ON p.id = po.product_id',
    columnas: {
      medio: ['h.payment_method', 'texto'], pasarela_tarjeta: ['h.card_provider', 'texto'], casa: ['p.name', 'texto'], servicio: ['po.name_es', 'texto'],
      fecha_servicio: ['h.service_date', 'fecha'], pasajeros: ['h.pax', 'numero'],
      cliente: [`h.payload->'customer'->>'name'`, 'texto'], email: [`h.payload->'customer'->>'email'`, 'texto'],
      telefono: [`h.payload->'customer'->>'phone'`, 'texto'], total_usd: [`(h.payload->>'total_usd')::numeric`, 'numero'],
      recomendador_codigo: [`h.payload->>'ref_code'`, 'texto'], vigente: ['h.expires_at > NOW()', 'si_no'],
      vence: ['h.expires_at', 'momento'], creado: ['h.created_at', 'momento'],
    },
    porDefecto: ['medio', 'casa', 'servicio', 'fecha_servicio', 'pasajeros', 'cliente', 'total_usd', 'vigente', 'vence'],
    orden: { columna: 'vence', descendente: true },
  },
  reclamos_atribucion: {
    descripcion: 'Reclamos de ventas online sin recomendador hechos por personas de un equipo.',
    from: `order_attribution_requests r JOIN orders o ON o.id = r.order_id
      JOIN seller_members m ON m.id = r.seller_member_id JOIN sellers s ON s.id = m.seller_id`,
    columnas: {
      orden: [`'#' || o.order_number`, 'texto'], recomendador_codigo: ['s.code', 'texto'], recomendador: ['s.name', 'texto'],
      persona: ['m.name', 'texto'], estado: ['r.status', 'texto'], creado: ['r.created_at', 'momento'], resuelto: ['r.resolved_at', 'momento'],
    },
    porDefecto: ['orden', 'recomendador', 'persona', 'estado', 'creado'],
    orden: { columna: 'creado', descendente: true },
  },
  historial_de_eventos: {
    descripcion: 'Historial de todo lo que pasó con las órdenes (tipo de evento y cuándo). El detalle de una orden está en detalle_orden.',
    from: 'payment_events e LEFT JOIN orders o ON o.id = e.order_id',
    columnas: { orden: [`'#' || o.order_number`, 'texto'], tipo: ['e.event_type', 'texto'], cuando: ['e.created_at', 'momento'] },
    porDefecto: ['orden', 'tipo', 'cuando'],
    orden: { columna: 'cuando', descendente: true },
  },
  avisos_a_recomendadores: {
    descripcion: 'Notificaciones que recibió cada recomendador en su portal.',
    from: 'seller_notifications n JOIN sellers s ON s.id = n.seller_id',
    columnas: {
      recomendador_codigo: ['s.code', 'texto'], recomendador: ['s.name', 'texto'], tipo: ['n.type', 'texto'], titulo: ['n.title', 'texto'],
      texto: ['n.body', 'texto'], creado: ['n.created_at', 'momento'], leido: ['n.read_at', 'momento'],
    },
    porDefecto: ['recomendador', 'titulo', 'creado', 'leido'],
    orden: { columna: 'creado', descendente: true },
  },
  escaneos_qr: {
    descripcion: 'Escaneos del QR de cada recomendador, un total por día (aproximado; se cuentan desde diciembre de 2026). Un día sin fila es cero.',
    from: 'seller_qr_scans q JOIN sellers s ON s.id = q.seller_id',
    columnas: { recomendador_codigo: ['s.code', 'texto'], recomendador: ['s.name', 'texto'], dia: ['q.day', 'fecha'], escaneos: ['q.scans', 'numero'] },
    porDefecto: ['recomendador', 'dia', 'escaneos'],
    orden: { columna: 'dia', descendente: true },
  },
  casas: {
    descripcion: 'Casas de tango (productos). dias: 1 = lunes … 7 = domingo.',
    from: 'products p LEFT JOIN categories c ON c.id = p.category_id',
    columnas: {
      nombre: ['p.name', 'texto'], slug: ['p.slug', 'texto'], categoria: ['c.name_es', 'texto'], activa: ['p.is_active', 'si_no'],
      enlace: [`'/admin/products/' || p.id`, 'texto'],
      barrio: ['p.neighborhood_es', 'texto'], direccion: ['p.address_es', 'texto'], precio_desde_usd: ['p.starting_price_usd', 'numero'],
      dias: ['p.available_days', 'texto'], acepta_menores: ['p.accepts_children', 'si_no'],
      edad_menores: ['p.children_age_label', 'texto'], edad_infantes: ['p.infant_age_label', 'texto'],
      horario_cena_show: ['p.dinner_show_time_es', 'texto'], horario_solo_show: ['p.show_only_time_es', 'texto'],
      retiro_cena_show: ['p.dinner_transfer_window_es', 'texto'], retiro_solo_show: ['p.show_only_transfer_window_es', 'texto'],
      resumen: ['p.short_description_es', 'texto'], descripcion: ['p.long_description_es', 'texto'], creada: ['p.created_at', 'momento'],
    },
    porDefecto: ['nombre', 'activa', 'barrio', 'precio_desde_usd', 'dias', 'acepta_menores', 'enlace'],
    orden: { columna: 'nombre' },
  },
  servicios: {
    descripcion: 'Servicios de cada casa: precios de venta, traslado, netos, capacidad por día y ajuste de comisión.',
    from: 'product_options po JOIN products p ON p.id = po.product_id',
    columnas: {
      casa: ['p.name', 'texto'], casa_activa: ['p.is_active', 'si_no'], servicio: ['po.name_es', 'texto'], codigo: ['po.code', 'texto'],
      enlace: [`'/admin/products/' || p.id || '?tab=options'`, 'texto'],
      activo: ['po.is_active', 'si_no'], con_cena: ['po.has_dinner', 'si_no'], descripcion: ['po.description_es', 'texto'],
      incluye: ['po.includes_es', 'texto'],
      precio_adulto_usd: ['po.price_adult_usd', 'numero'], precio_menor_usd: ['po.price_child_usd', 'numero'],
      traslado_modo: ['po.transfer_mode', 'texto'], traslado_usd: ['po.transfer_price_usd', 'numero'],
      traslado_palermo_usd: ['po.transfer_price_usd_palermo', 'numero'], neto_moneda: ['po.net_price_currency', 'texto'],
      neto_adulto_usd: ['po.net_price_adult_usd', 'numero'], neto_menor_usd: ['po.net_price_child_usd', 'numero'],
      neto_traslado_usd: ['po.net_transfer_price_usd', 'numero'], neto_traslado_palermo_usd: ['po.net_transfer_price_usd_palermo', 'numero'],
      neto_adulto_ars: ['po.net_price_adult_ars', 'numero'], neto_menor_ars: ['po.net_price_child_ars', 'numero'],
      neto_traslado_ars: ['po.net_transfer_price_ars', 'numero'], neto_traslado_palermo_ars: ['po.net_transfer_price_ars_palermo', 'numero'],
      capacidad_diaria: ['po.default_capacity_per_day', 'numero'], dias: ['po.available_days', 'texto'],
      ajuste_comision_pct: ['po.commission_adjustment_percent', 'numero'],
      aviso_quedan_pocos: ['po.low_availability_threshold', 'numero'], muestra_lugares_libres: ['po.show_remaining_count', 'si_no'],
    },
    porDefecto: ['casa', 'servicio', 'activo', 'precio_adulto_usd', 'precio_menor_usd', 'traslado_modo', 'traslado_usd', 'capacidad_diaria', 'enlace'],
    orden: { columna: 'casa' },
  },
  menus: {
    descripcion: 'Menús cargados por casa o servicio.',
    from: 'product_menus mn JOIN products p ON p.id = mn.product_id LEFT JOIN product_options po ON po.id = mn.option_id',
    columnas: {
      casa: ['p.name', 'texto'], servicio: ['po.name_es', 'texto'], titulo: ['mn.title', 'texto'], visible: ['mn.is_visible', 'si_no'],
      contenido: ['mn.content_html', 'texto'], actualizado: ['mn.updated_at', 'momento'],
    },
    porDefecto: ['casa', 'servicio', 'titulo', 'visible'],
    orden: { columna: 'casa' },
  },
  categorias: {
    descripcion: 'Categorías del catálogo.',
    from: 'categories c',
    columnas: { nombre: ['c.name_es', 'texto'], slug: ['c.slug', 'texto'], activa: ['c.is_active', 'si_no'], orden: ['c.display_order', 'numero'] },
    porDefecto: ['nombre', 'slug', 'activa'],
    orden: { columna: 'orden' },
  },
  fechas_especiales: {
    descripcion: 'Fechas con capacidad cambiada o cerradas a mano. Los cupos libres de un día salen de la herramienta disponibilidad.',
    from: 'option_availability oa JOIN product_options po ON po.id = oa.option_id JOIN products p ON p.id = po.product_id',
    columnas: {
      casa: ['p.name', 'texto'], servicio: ['po.name_es', 'texto'], fecha: ['oa.date', 'fecha'],
      capacidad: ['oa.capacity_override', 'numero'], cerrada: ['oa.is_closed', 'si_no'], notas: ['oa.notes', 'texto'],
    },
    porDefecto: ['casa', 'servicio', 'fecha', 'capacidad', 'cerrada', 'notas'],
    orden: { columna: 'fecha', descendente: true },
  },
  ajustes_de_comision: {
    descripcion: 'Ajustes especiales de comisión por servicio y perfil de recomendador (reemplazan al ajuste del servicio). La comisión base por perfil está en configuracion.',
    from: `option_kind_commission_adjustments k JOIN product_options po ON po.id = k.option_id
      JOIN products p ON p.id = po.product_id`,
    columnas: {
      casa: ['p.name', 'texto'], servicio: ['po.name_es', 'texto'], perfil: ['k.seller_kind', 'texto'],
      ajuste_pct: ['k.adjustment_percent', 'numero'], actualizado: ['k.updated_at', 'momento'],
    },
    porDefecto: ['casa', 'servicio', 'perfil', 'ajuste_pct'],
    orden: { columna: 'casa' },
  },
  configuracion: {
    descripcion: `Ajustes guardados en Settings y textos de la web (clave y valor). Claves: ${CLAVES_CONFIGURACION.join(', ')}. Si una clave no está, rige el valor por defecto del manual.`,
    from: `(SELECT * FROM settings WHERE key IN (${CLAVES_CONFIGURACION.map((k) => `'${k}'`).join(', ')})) st`,
    columnas: { clave: ['st.key', 'texto'], valor: ['st.value', 'texto'], descripcion: ['st.description', 'texto'], actualizado: ['st.updated_at', 'momento'] },
    porDefecto: ['clave', 'valor', 'actualizado'],
    orden: { columna: 'clave' },
  },
  reportes_a_desarrollo: {
    descripcion: 'Tickets que los admins subieron al tablero de Trello, con su identificador (ej. BUG-12). El avance de cada uno (lista, comentarios) se consulta con consultar_tablero.',
    from: `(SELECT * FROM assistant_tickets WHERE trello_url IS NOT NULL) tk LEFT JOIN admin_users au ON au.id = tk.admin_id`,
    columnas: {
      identificador: ['tk.code', 'texto'], titulo: ['tk.title', 'texto'], subido_por: ['au.full_name', 'texto'],
      link: ['tk.trello_url', 'texto'], creado: ['tk.created_at', 'momento'],
    },
    porDefecto: ['identificador', 'titulo', 'subido_por', 'creado'],
    orden: { columna: 'creado', descendente: true },
  },
  usuarios_admin: {
    descripcion: 'Usuarios del panel de administración (solo lo puede consultar un super_admin).',
    soloSuperAdmin: true,
    from: 'admin_users au',
    columnas: {
      nombre: ['au.full_name', 'texto'], email: ['au.email', 'texto'], rol: ['au.role', 'texto'], activo: ['au.is_active', 'si_no'],
      ultimo_ingreso: ['au.last_login_at', 'momento'], creado: ['au.created_at', 'momento'],
    },
    porDefecto: ['nombre', 'email', 'rol', 'activo', 'ultimo_ingreso'],
    orden: { columna: 'nombre' },
  },
};

/** Texto que ve el modelo: qué conjuntos hay y con qué columnas. */
export function datasetsHelp(datasets: Record<string, Dataset> = DATASETS): string {
  return Object.entries(datasets)
    .map(([name, d]) => {
      const cols = Object.entries(d.columnas).map(([c, [, type]]) => (type === 'numero' ? `${c}#` : c));
      return `• ${name}: ${d.descripcion} Columnas: ${cols.join(', ')}.`;
    })
    .join('\n');
}
