// ¿Una conversación del asistente quedó vieja? (sin base ni config: testeado en outdatedSession.test.ts)
//
// Cada sesión de Managed Agents queda fijada a la versión del agente con la que nació: si después se
// actualiza el asistente (reglas, manual, herramientas, modelo, acceso al código), una conversación
// abierta sigue con lo viejo. En ese caso la próxima pregunta arranca una conversación nueva.

export interface AgentVersions {
  sessions: { retrieve(id: string): PromiseLike<{ agent: { id: string; version: number } }> };
  agents: { retrieve(id: string): PromiseLike<{ version: number }> };
}

export async function isSessionOutdated(api: AgentVersions, sessionId: string, agentId: string): Promise<boolean> {
  try {
    const [session, agent] = await Promise.all([api.sessions.retrieve(sessionId), api.agents.retrieve(agentId)]);
    return session.agent.id !== agentId || session.agent.version < agent.version;
  } catch {
    // Ante la duda se sigue en la misma: una falla de red no puede cortarle la charla al admin.
    return false;
  }
}
