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
    id: 'qr-y-alias',
    title: 'Compartí tu QR y tu alias',
    summary: 'Cómo conseguir que cada reserva quede a tu nombre.',
    duration: '1:08',
    audience: 'todos',
    src: '/guia/qr-y-alias.mp4',
    poster: '/guia/qr-y-alias.jpg',
    learn: [
      'Dónde ver tu alias y cómo se lo decís al cliente',
      'Compartir tu link de referido por WhatsApp o copiarlo',
      'Descargar tu QR para imprimirlo: no cambia nunca',
      'Qué ve el pasajero al abrir tu link',
    ],
  },
  {
    id: 'efectivo',
    title: 'Cargá una reserva en efectivo',
    summary: 'Desde la reserva hasta confirmar el cobro, paso a paso.',
    duration: '1:56',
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
    duration: '1:36',
    audience: 'equipo',
    src: '/guia/equipo.mp4',
    poster: '/guia/equipo.jpg',
    learn: [
      'Qué es Mi equipo y por qué no cambia tu comisión',
      'El PIN de administrador: para qué se pide',
      'Sumar a una persona: PIN, teléfono con WhatsApp y email',
      'Indicar quién cerró cada venta, con su PIN',
    ],
  },
  {
    id: 'ordenes-y-liquidaciones',
    title: 'Seguí tus órdenes y liquidaciones',
    summary: 'Los estados de cada venta y cómo se liquida tu incentivo.',
    duration: '1:04',
    audience: 'todos',
    src: '/guia/ordenes-y-liquidaciones.mp4',
    poster: '/guia/ordenes-y-liquidaciones.jpg',
    learn: [
      'Qué significan Pendiente, Cobrada, Rendida y Pagada',
      'Filtrar tus ventas por estado y por fechas',
      'La columna Liquidado y el detalle de cada venta',
      'Cómo se liquida: online y en efectivo',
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
