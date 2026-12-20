// Catálogo de pantallas del panel a las que el asistente puede mandar al admin con un enlace.
//
// Es la fuente única: de acá sale lo que el asistente conoce (su prompt), y apps/web/tests/
// panelLinks.test.ts comprueba que cada ruta exista en la app, que la web la acepte como enlace y que
// las secciones y pestañas estén de verdad en esas pantallas. Si agregás o movés una pantalla,
// actualizá esto, apps/web/src/lib/panelLinks.ts y volvé a correr `asistente:setup`.
// {algo} es un dato que se completa.

export interface PanelRoute { ruta: string; nombre: string; para: string }

export const PANEL_ROUTES: PanelRoute[] = [
  { ruta: '/admin', nombre: 'Dashboard', para: 'resumen y accesos rápidos' },

  { ruta: '/admin/orders', nombre: 'Órdenes', para: 'lista de órdenes; crear una reserva' },
  { ruta: '/admin/orders?estado={estado}', nombre: 'Órdenes filtradas', para: 'estado: pending (pendientes), paid (pagadas), failed, cancelled, expired (caducadas), refunded' },
  { ruta: '/admin/orders?recomendador={codigo}', nombre: 'Órdenes de un recomendador', para: 'se puede combinar con estado, desde y hasta' },
  { ruta: '/admin/orders?desde={YYYY-MM-DD}&hasta={YYYY-MM-DD}', nombre: 'Órdenes por fecha de compra', para: 'rango por el día en que se creó la orden (no el día del show)' },
  { ruta: '/admin/orders/{id_completo}', nombre: 'Detalle de una orden', para: 'historial y las acciones que permita su estado y medio de pago (cobrar, modificar, reprogramar, cancelar, reintegrar solo si está pagada con tarjeta). Usá el enlace que traen los datos' },
  { ruta: '/admin/archivo', nombre: 'Archivo de órdenes', para: 'órdenes archivadas; restaurarlas' },
  { ruta: '/admin/holds', nombre: 'Cupos en espera', para: 'clientes pagando ahora mismo' },

  { ruta: '/admin/products', nombre: 'Productos', para: 'casas de tango' },
  { ruta: '/admin/products/new', nombre: 'Nueva casa', para: 'dar de alta una casa' },
  { ruta: '/admin/products/{id}', nombre: 'Casa: datos generales', para: 'nombre, textos, días que opera, edades' },
  { ruta: '/admin/products/{id}?tab=options', nombre: 'Casa: servicios y precios', para: 'precios, traslado, netos, cupo diario' },
  { ruta: '/admin/products/{id}?tab=menu', nombre: 'Casa: menú', para: 'menú de la cena' },
  { ruta: '/admin/products/{id}?tab=availability', nombre: 'Casa: disponibilidad por fecha', para: 'cerrar o cambiar el cupo de fechas de esa casa' },
  { ruta: '/admin/products/{id}?tab=images', nombre: 'Casa: imágenes', para: 'fotos' },
  { ruta: '/admin/products/{id}?tab=commission', nombre: 'Casa: comisión', para: 'ajustes de comisión de sus servicios' },
  { ruta: '/admin/products/bulk-capacity', nombre: 'Cupos', para: 'cupos de todas las casas' },
  { ruta: '/admin/products/bulk-capacity?fecha={YYYY-MM-DD}#cupo-por-fecha', nombre: 'Cupos de una fecha', para: 'ver y cambiar el cupo de ese día' },
  { ruta: '/admin/products/bulk-capacity#horario-limite', nombre: 'Horario límite de reservas', para: 'hasta qué hora se vende para hoy' },
  { ruta: '/admin/products/bulk-capacity#horizonte-de-venta', nombre: 'Horizonte de venta', para: 'hasta cuántos meses adelante se vende' },

  { ruta: '/admin/sellers', nombre: 'Recomendadores', para: 'lista de recomendadores' },
  { ruta: '/admin/sellers/new', nombre: 'Nuevo recomendador', para: 'dar de alta' },
  { ruta: '/admin/sellers/{id}', nombre: 'Recomendador: datos', para: 'permisos, contacto, acceso al portal. Usá el enlace que traen los datos' },
  { ruta: '/admin/sellers/{id}?tab=qr', nombre: 'Recomendador: código QR', para: 'descargar el QR y el link' },
  { ruta: '/admin/sellers/{id}?tab=ordenes', nombre: 'Recomendador: órdenes', para: 'todas sus órdenes, con filtros de estado, fechas y persona del equipo' },
  { ruta: '/admin/sellers/{id}?tab=orders', nombre: 'Recomendador: ventas e incentivos', para: 'LIQUIDAR comisiones y marcar efectivo rendido' },
  { ruta: '/admin/sellers/{id}?tab=team', nombre: 'Recomendador: equipo', para: 'personas con PIN (solo si tiene equipo habilitado)' },

  { ruta: '/admin/content', nombre: 'Contenido: Nosotros', para: 'texto de la web' },
  { ruta: '/admin/content?tab=terms', nombre: 'Contenido: términos y condiciones', para: 'términos' },
  { ruta: '/admin/content?tab=faq', nombre: 'Contenido: preguntas de clientes', para: 'FAQ públicas' },
  { ruta: '/admin/content?tab=seller-faq', nombre: 'Contenido: preguntas de recomendadores', para: 'FAQ del portal' },

  { ruta: '/admin/settings', nombre: 'Settings', para: 'configuración general' },
  { ruta: '/admin/settings#tipo-de-cambio', nombre: 'Settings: tipo de cambio', para: 'dólar y markup' },
  { ruta: '/admin/settings#comision-base', nombre: 'Settings: comisión base por perfil', para: 'porcentaje por perfil' },
  { ruta: '/admin/settings#ventanas-horarias', nombre: 'Settings: ventanas horarias', para: 'anticipación para modificar y cancelar' },
  { ruta: '/admin/settings#emails', nombre: 'Settings: emails', para: 'email del admin y dirección de respuesta' },
  { ruta: '/admin/settings#whatsapp', nombre: 'Settings: WhatsApp de contacto', para: 'número de soporte' },
  { ruta: '/admin/settings#archivo-automatico', nombre: 'Settings: archivo automático', para: 'a los cuántos días se archivan las órdenes cerradas' },
  { ruta: '/admin/settings#modo-mantenimiento', nombre: 'Settings: modo mantenimiento', para: 'frenar las ventas públicas' },

  { ruta: '/admin/hotels', nombre: 'Hoteles', para: 'puntos de retiro del traslado: agregar, editar, desactivar o eliminar hoteles' },
  { ruta: '/admin/admins', nombre: 'Admins', para: 'usuarios del panel (solo super_admin)' },
];

export function panelRoutesHelp(): string {
  return PANEL_ROUTES.map((r) => `- ${r.nombre}: \`${r.ruta}\` — ${r.para}`).join('\n');
}
