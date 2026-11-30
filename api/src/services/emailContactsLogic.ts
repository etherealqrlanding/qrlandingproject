// Qué casillas usan los emails: a quién avisarle al admin y a dónde llegan las respuestas.
// Lógica pura (sin DB ni config) para poder testearla.
//
// Por qué existe: el email de administración va a cambiar (hoy es una casilla provisoria) y
// estaba repartido en ~30 envíos + una variable de Render + un default en código. Ahora se
// configura desde el panel (Settings) y se cambia sin deploy. Prioridad:
//   admin    → panel → ADMIN_NOTIFICATION_EMAIL (Render) → nadie
//   reply-to → panel → EMAIL_REPLY_TO (Render) → el mismo email de admin → nadie
// "nadie" en reply-to significa que no se manda el header (las respuestas van al remitente).

export interface StoredEmailContacts {
  admin_notification_email?: string | null;
  reply_to?: string | null;
}

export interface EnvEmailContacts {
  ADMIN_NOTIFICATION_EMAIL?: string | null;
  EMAIL_REPLY_TO?: string | null;
}

export type ContactSource = 'panel' | 'entorno' | 'email de admin' | 'sin configurar';

export interface ResolvedEmailContacts {
  adminEmail: string | null;
  adminSource: ContactSource;
  replyTo: string | null;
  replyToSource: ContactSource;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Normaliza un email: recorta espacios, pasa a minúsculas y devuelve null si está vacío o es inválido. */
export function cleanEmail(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const s = v.trim().toLowerCase();
  return s && EMAIL_RE.test(s) ? s : null;
}

export function resolveEmailContacts(
  stored: StoredEmailContacts | null | undefined,
  env: EnvEmailContacts,
): ResolvedEmailContacts {
  const panelAdmin = cleanEmail(stored?.admin_notification_email);
  const envAdmin = cleanEmail(env.ADMIN_NOTIFICATION_EMAIL);
  const adminEmail = panelAdmin ?? envAdmin;
  const adminSource: ContactSource = panelAdmin ? 'panel' : envAdmin ? 'entorno' : 'sin configurar';

  const panelReply = cleanEmail(stored?.reply_to);
  const envReply = cleanEmail(env.EMAIL_REPLY_TO);
  const replyTo = panelReply ?? envReply ?? adminEmail;
  const replyToSource: ContactSource = panelReply ? 'panel' : envReply ? 'entorno' : adminEmail ? 'email de admin' : 'sin configurar';

  return { adminEmail, adminSource, replyTo, replyToSource };
}
