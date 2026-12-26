// Videos de la sección «Guía» del portal del recomendador. Lógica pura (sin React) para poder probarla.
//
// Cada video lleva una audiencia: lo que explica solo sirve si la cuenta tiene esa función habilitada.
//   · todos:    sirve a cualquier recomendador.
//   · efectivo: solo cuentas «permanentes» (sellers.is_permanent) —las que cobran en efectivo—.
//   · tarjeta:  solo cuentas con tarjeta/PIX habilitados (sellers.card_enabled).
//   · equipo:   solo cuentas con «Mi equipo» habilitado (sellers.team_enabled).
// Así nadie ve instrucciones de algo que no puede usar; si el admin prende una función, el video aparece solo.
//
// Los archivos viven en `public/guia/` (video 720p + portada). Se generan con `videos/` (ver videos/ESTILO.md).

export type GuideAudience = 'todos' | 'efectivo' | 'tarjeta' | 'equipo';

export interface GuideVideo {
  id: string;
  title: string;
  summary: string;
  /** Duración para mostrar, «m:ss». */
  duration: string;
  audience: GuideAudience;
  src: string;
  poster: string;
  /** «Qué vas a aprender»: lo mismo que explican las tarjetas del video, en una línea cada una. */
  learn: string[];
}

export const GUIDE_VIDEOS: GuideVideo[] = [
  {
    id: 'que-es-tango-qr',
    title: '¿Qué es Tango QR?',
    summary: 'Un pantallazo de cómo funciona y qué vas a encontrar en tu portal.',
    duration: '0:55',
    audience: 'todos',
    src: '/guia/que-es-tango-qr.mp4',
    poster: '/guia/que-es-tango-qr.jpg',
    learn: [
      'Cómo funciona: vos recomendás, el pasajero reserva y ganás tu incentivo',
      'Qué hay en el Catálogo y en Nueva Reserva',
      'Dónde seguir tus Órdenes y Mi cuenta',
      'Dónde están las Notificaciones, la Guía y la Ayuda',
    ],
  },
  {
    id: 'cuanto-ganas',
    title: 'Cuánto ganás con cada venta',
    summary: 'Cómo se calcula tu ganancia online y en efectivo, y cuándo la cobrás.',
    duration: '1:10',
    audience: 'todos',
    src: '/guia/cuanto-ganas.mp4',
    poster: '/guia/cuanto-ganas.jpg',
    learn: [
      'Qué muestra cada número de tu Resumen',
      'Venta online: nosotros cobramos y te liquidamos tu incentivo',
      'Venta en efectivo: te quedás con tu parte y rendís el neto',
      'Dónde ver cada pago que te hicimos',
    ],
  },
  {
    id: 'tu-archivo',
    title: 'Tu Archivo',
    summary: 'Dónde quedan tus órdenes terminadas y cómo recuperar una.',
    duration: '0:47',
    audience: 'todos',
    src: '/guia/tu-archivo.mp4',
    poster: '/guia/tu-archivo.jpg',
    learn: [
      'Qué órdenes van al Archivo y cuándo llegan',
      'Filtrar por tipo de orden y por fechas',
      'Restaurar una orden archivada por error',
      'Descargar tu archivo en CSV',
    ],
  },
  {
    id: 'configuracion',
    title: 'Qué ves en Configuración',
    summary: 'Los valores que define el equipo y afectan tus reservas.',
    duration: '0:58',
    audience: 'todos',
    src: '/guia/configuracion.mp4',
    poster: '/guia/configuracion.jpg',
    learn: [
      'El tipo de cambio con el que se cobra y se calcula tu incentivo',
      'Anticipación mínima para modificar y para cancelar',
      'Archivado automático y horario límite de reservas',
      'Cupo por fecha: qué días tienen pocos lugares',
    ],
  },
  {
    id: 'qr-y-alias',
    title: 'Compartí tu QR y tu alias',
    summary: 'Cómo conseguir que cada reserva quede a tu nombre.',
    duration: '1:13',
    audience: 'todos',
    src: '/guia/qr-y-alias.mp4',
    poster: '/guia/qr-y-alias.jpg',
    learn: [
      'Dónde ver tu alias y cómo se lo decís al cliente',
      'Compartir tu link de referido por WhatsApp o copiarlo',
      'Descargar tu QR para imprimirlo (no cambia nunca) y ver cuántas veces lo escanearon',
      'Qué ve el pasajero al abrir tu link',
    ],
  },
  {
    id: 'efectivo',
    title: 'Cargá una reserva en efectivo',
    summary: 'Desde la reserva hasta confirmar el cobro, paso a paso.',
    duration: '1:52',
    audience: 'efectivo',
    src: '/guia/efectivo.mp4',
    poster: '/guia/efectivo.jpg',
    learn: [
      'Qué campos son obligatorios y por qué el email se escribe dos veces',
      'Cómo funcionan el calendario, los pasajeros y el traslado',
      'El plazo de 12 horas para cobrar y qué pasa si vence',
      'Confirmar el cobro y qué es el neto a rendir',
    ],
  },
  {
    id: 'modificar-reserva',
    title: 'Modificá una reserva en efectivo',
    summary: 'Sumá o quitá pasajeros, cambiá el traslado o la fecha.',
    duration: '1:21',
    audience: 'efectivo',
    src: '/guia/modificar-reserva.mp4',
    poster: '/guia/modificar-reserva.jpg',
    learn: [
      'Cuándo se puede modificar: antes del show, con la anticipación mínima y sin rendir el neto',
      'Qué pasa con la plata al quitar pasajeros: devolvés la diferencia si ya cobraste',
      'Qué es una ampliación pendiente al sumar pasajeros y cómo se cobra',
      'Por qué con una ampliación pendiente no se puede volver a modificar',
    ],
  },
  {
    id: 'cancelar-reserva',
    title: 'Cancelá una reserva en efectivo',
    summary: 'Cuándo se puede y qué pasa con el pasajero.',
    duration: '1:05',
    audience: 'efectivo',
    src: '/guia/cancelar-reserva.mp4',
    poster: '/guia/cancelar-reserva.jpg',
    learn: [
      'Cuándo se puede cancelar y por qué las ventas online las cancela el administrador',
      'Escribir el motivo: le llega al pasajero por email',
      'Qué pasa al cancelar: se avisa al pasajero y al administrador, y se libera el lugar',
      'Devolverle el dinero al pasajero si ya habías cobrado, y por qué una venta rendida no se puede cancelar',
    ],
  },
  {
    id: 'tarjeta',
    title: 'Cargá una reserva con tarjeta o PIX',
    summary: 'Enviale el link de pago al pasajero y seguí la reserva.',
    duration: '1:17',
    audience: 'tarjeta',
    src: '/guia/tarjeta.mp4',
    poster: '/guia/tarjeta.jpg',
    learn: [
      'Elegir Tarjeta o PIX y cómo se cobra cada uno',
      'Qué pasa al enviar el link: le llega al pasajero por email',
      'El plazo de 3 horas del link y qué hacer si no lo recibe',
      'Tu incentivo estimado y quién gestiona los cambios',
    ],
  },
  {
    id: 'equipo',
    title: 'Sumá a tu equipo y usá el PIN',
    summary: 'Cómo cargar personas y saber quién cerró cada venta.',
    duration: '1:29',
    audience: 'equipo',
    src: '/guia/equipo.mp4',
    poster: '/guia/equipo.jpg',
    learn: [
      'Qué es Mi equipo y por qué no cambia tu incentivo',
      'El PIN de administrador: para qué se pide',
      'Sumar a una persona: PIN, teléfono con WhatsApp y email',
      'Indicar quién cerró cada venta, con su PIN',
    ],
  },
  {
    id: 'ordenes-y-liquidaciones',
    title: 'Seguí tus órdenes y liquidaciones',
    summary: 'Los estados de cada venta y cómo se liquida tu incentivo.',
    duration: '1:10',
    audience: 'todos',
    src: '/guia/ordenes-y-liquidaciones.mp4',
    poster: '/guia/ordenes-y-liquidaciones.jpg',
    learn: [
      'Qué significan Pendiente, Cobrada, Rendida y Pagada',
      'Filtrar tus ventas por estado y por fechas',
      'La columna Liquidado y el detalle de cada venta',
      'Mi cuenta: cómo se liquida y cómo ir a cada orden desde el historial',
    ],
  },
];

export const AUDIENCE_LABEL: Record<GuideAudience, string> = {
  todos: 'Para todos',
  efectivo: 'Efectivo',
  tarjeta: 'Tarjeta y PIX',
  equipo: 'Mi equipo',
};

/** Lo que la cuenta tiene habilitado (las dos banderas que ya trae GET /api/seller/me). */
export interface GuideAccount { is_permanent: boolean; card_enabled: boolean; team_enabled?: boolean }

export function canSeeGuideVideo(video: Pick<GuideVideo, 'audience'>, account: GuideAccount): boolean {
  if (video.audience === 'efectivo') return account.is_permanent;
  if (video.audience === 'tarjeta') return account.card_enabled;
  if (video.audience === 'equipo') return account.team_enabled === true;
  return true;
}

/** Los videos que le corresponden a esta cuenta, en el orden del catálogo. Sin sesión cargada: solo los generales. */
export function visibleGuideVideos(account: GuideAccount | null | undefined, videos: GuideVideo[] = GUIDE_VIDEOS): GuideVideo[] {
  const cuenta = account ?? { is_permanent: false, card_enabled: false };
  return videos.filter((v) => canSeeGuideVideo(v, cuenta));
}
