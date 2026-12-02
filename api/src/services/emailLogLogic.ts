// Registro de mails en el historial de la orden. Regla pura (sin base ni config): decide qué evento
// se anota para un envío. Se guarda a quién iba (cliente / recomendador / admin) y el asunto, nunca la
// dirección: el historial lo lee también el recomendador y no tiene por qué ver el mail del admin.
export type EmailAudience = 'CLIENTE' | 'VENDEDOR' | 'ADMIN';

export const EMAIL_EVENT_SENT = 'email_sent';
export const EMAIL_EVENT_FAILED = 'email_failed';

export function emailLogEvent(
  result: { sent: boolean; error?: string; providerId?: string },
  info: { audience?: EmailAudience; subject: string },
): { eventType: string; payload: Record<string, unknown> } {
  const base = {
    audience: info.audience ?? null,
    subject: info.subject.slice(0, 200),
    // Id del mail en Resend (no es una dirección): une este envío con el aviso de entrega o rebote que llega después.
    ...(result.providerId ? { provider_id: result.providerId } : {}),
  };
  return result.sent
    ? { eventType: EMAIL_EVENT_SENT, payload: base }
    : { eventType: EMAIL_EVENT_FAILED, payload: { ...base, error: (result.error ?? 'No se pudo enviar').slice(0, 300) } };
}
