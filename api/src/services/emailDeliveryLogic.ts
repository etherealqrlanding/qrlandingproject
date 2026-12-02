// Entrega de mails según Resend (webhook). "email_sent" solo dice que Resend ACEPTÓ el mail; recién este aviso dice
// si llegó, rebotó, el cliente lo marcó como spam o quedó demorado. Regla pura (sin base ni config) y con tests.
//
// Nunca se guarda la dirección del destinatario: el historial de la orden lo lee también el recomendador.
export type DeliveryKind = 'delivered' | 'bounced' | 'complained' | 'delayed' | 'failed';

export interface ParsedDelivery {
  kind: DeliveryKind;
  emailId: string;
  subject: string | null;
  /** Motivo legible (tipo de rebote, mensaje del proveedor), sin direcciones. */
  reason: string | null;
}

const TYPES: Record<string, DeliveryKind> = {
  'email.delivered': 'delivered',
  'email.bounced': 'bounced',
  'email.complained': 'complained',
  'email.delivery_delayed': 'delayed',
  'email.failed': 'failed',
};

/** Eventos de Resend a los que se suscribe el webhook (los demás — aperturas, clics — no interesan). */
export const RESEND_WEBHOOK_EVENTS = Object.keys(TYPES);

const str = (v: unknown, max = 300): string | null => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);

// Quita direcciones de email que Resend a veces incluye en el mensaje del rebote.
const sinMails = (s: string | null): string | null => (s ? s.replace(/[^\s<>"']+@[^\s<>"']+/g, '[email]') : s);

export function parseResendEvent(body: unknown): ParsedDelivery | null {
  const b = body as { type?: unknown; data?: Record<string, unknown> } | null;
  const kind = typeof b?.type === 'string' ? TYPES[b.type] : undefined;
  const data = b?.data;
  const emailId = str(data?.email_id, 100);
  if (!kind || !data || !emailId) return null;
  const bounce = data.bounce as Record<string, unknown> | undefined;
  const failed = data.failed as Record<string, unknown> | undefined;
  const reason = sinMails(
    [str(bounce?.type, 60), str(bounce?.subType, 60), str(bounce?.message), str(failed?.reason), str(data.reason)]
      .filter(Boolean).join(' · ') || null,
  );
  return { kind, emailId, subject: str(data.subject, 200), reason };
}

const EVENT_TYPE: Record<DeliveryKind, string> = {
  delivered: 'email_delivered',
  bounced: 'email_bounced',
  complained: 'email_complained',
  delayed: 'email_delayed',
  failed: 'email_failed',
};

export function deliveryEvent(p: ParsedDelivery, original?: { audience?: string | null; subject?: string | null }) {
  return {
    eventType: EVENT_TYPE[p.kind],
    payload: {
      audience: original?.audience ?? null,
      subject: original?.subject ?? p.subject,
      ...(p.reason ? { error: p.reason } : {}),
      provider_id: p.emailId,
    } as Record<string, unknown>,
  };
}

/** Rebote, queja o falla: el admin tiene que enterarse (un voucher o un link de acceso que no llegó). */
export const needsAlert = (p: ParsedDelivery): boolean => p.kind === 'bounced' || p.kind === 'complained' || p.kind === 'failed';
