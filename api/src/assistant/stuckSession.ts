// Destrabar una conversación del asistente (sin base ni config: testeado en stuckSession.test.ts).
//
// Si un turno se corta a la mitad (deploy o reinicio de la API, tiempo agotado), la sesión de Managed
// Agents queda esperando el resultado de una consulta que ya nadie va a mandar, y rechaza con 400
// cualquier mensaje nuevo: la conversación quedaba rota para siempre. `user.interrupt` cierra esas
// consultas colgadas sin que el agente retome la respuesta vieja.
import type Anthropic from '@anthropic-ai/sdk';

export type SessionEvents = Pick<Anthropic['beta']['sessions']['events'], 'list' | 'send'>;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function isWaitingForUs(events: SessionEvents, sessionId: string): Promise<boolean> {
  for await (const ev of events.list(sessionId, { order: 'desc', types: ['session.status_idle'], limit: 1 })) {
    return ev.type === 'session.status_idle' && ev.stop_reason.type === 'requires_action';
  }
  return false;
}

/**
 * Llamar ANTES de abrir el stream y mandar el mensaje: el interrupt genera su propio
 * "terminé", que si se escuchara en el stream cortaría el turno nuevo. Devuelve si hubo que destrabar.
 */
export async function releaseStuckSession(
  events: SessionEvents, sessionId: string, { attempts = 10, waitMs = 500 } = {},
): Promise<boolean> {
  if (!(await isWaitingForUs(events, sessionId))) return false;
  await events.send(sessionId, { events: [{ type: 'user.interrupt' }] });
  for (let i = 0; i < attempts && (await isWaitingForUs(events, sessionId)); i++) await sleep(waitMs);
  return true;
}
