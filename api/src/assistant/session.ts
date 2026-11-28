// Un turno de conversación con el asistente (Claude Managed Agents).
//
// Anthropic corre el loop del agente; las herramientas son "custom tools" que ejecuta ESTA API
// (solo lectura, ver tools.ts): cuando el agente pide una, la sesión queda esperando nuestro
// `user.custom_tool_result`. Por eso el turno sigue escuchando hasta que la sesión queda idle por
// algo que NO sea `requires_action`.
//
// Patrones de la doc de Managed Agents que se respetan acá:
// - stream-first: se abre el stream antes de mandar el mensaje (si no, se pierden eventos);
// - si el stream se corta con una herramienta pendiente, la sesión se traba: al reconectar se
//   consolida con el historial (events.list) y se responden las que falten;
// - el tope de gasto es un `budget` de la sesión: lo hace cumplir la plataforma.
import Anthropic from '@anthropic-ai/sdk';
import { pool } from '../db.js';
import { config } from '../config.js';
import { toolsByName } from './tools.js';
import { truncateForModel, modelLabel } from './assistantLogic.js';
import { releaseStuckSession } from './stuckSession.js';
import { isSessionOutdated } from './outdatedSession.js';
import { hideCode } from './outputGuard.js';
import { ticketSchema, formatTicket } from './ticket.js';

export type AssistantStreamEvent =
  | { type: 'conversation'; id: string }
  | { type: 'renewed' }
  | { type: 'message'; id: string; text: string }
  | { type: 'tool'; name: string }
  | ({ type: 'ticket' } & AssistantTicket)
  | { type: 'done' }
  | { type: 'error'; message: string };

export interface AssistantTicket { id: string; titulo: string; cuerpo: string; trelloUrl?: string; trelloCode?: string }

/** El ticket que ve el admin, ya formateado y filtrado. null si los campos no alcanzan. */
function ticketFrom(id: string, input: unknown, fecha: Date): AssistantTicket | null {
  const parsed = ticketSchema.safeParse(input);
  if (!parsed.success) return null;
  const entorno = config.ASSISTANT_REPO_BRANCH === 'main' ? 'Producción' : 'Pruebas';
  const { titulo, cuerpo } = formatTicket(parsed.data, { entorno, fecha });
  return { id, titulo: hideCode(titulo), cuerpo: hideCode(cuerpo) };
}

export class AssistantError extends Error {
  constructor(public status: number, message: string) {
    super(message);
    this.name = 'AssistantError';
  }
}

let client: Anthropic | null = null;
function getClient(): Anthropic {
  if (!config.ANTHROPIC_API_KEY || !config.ASSISTANT_AGENT_ID || !config.ASSISTANT_ENVIRONMENT_ID) {
    throw new AssistantError(503, 'El asistente todavía no está configurado en este entorno.');
  }
  client ??= new Anthropic({ apiKey: config.ANTHROPIC_API_KEY });
  return client;
}

export function assistantConfigured(): boolean {
  return Boolean(config.ANTHROPIC_API_KEY && config.ASSISTANT_AGENT_ID && config.ASSISTANT_ENVIRONMENT_ID);
}

let modeloCache: { valor: string | null; hasta: number } | null = null;

/** El modelo con el que responde el agente, para el encabezado del chat. Si no se puede saber, null. */
export async function assistantModel(): Promise<string | null> {
  if (!assistantConfigured()) return null;
  if (modeloCache && modeloCache.hasta > Date.now()) return modeloCache.valor;
  try {
    const agent = await getClient().beta.agents.retrieve(config.ASSISTANT_AGENT_ID!, {}, { timeout: 5000, maxRetries: 0 });
    modeloCache = { valor: modelLabel(agent.model.id), hasta: Date.now() + 10 * 60_000 };
  } catch {
    // Es un dato decorativo: una falla no puede esconder el asistente.
    modeloCache = { valor: null, hasta: Date.now() + 60_000 };
  }
  return modeloCache.valor;
}

async function log(conversationId: number | null, adminId: string, kind: 'question' | 'tool' | 'error', toolName: string | null, detail: unknown) {
  await pool.query(
    `INSERT INTO assistant_log (conversation_id, admin_id, kind, tool_name, detail) VALUES ($1, $2, $3, $4, $5::jsonb)`,
    [conversationId, adminId, kind, toolName, JSON.stringify(detail ?? null)],
  ).catch((e) => console.error('[asistente] no se pudo registrar en assistant_log', e));
}

async function questionsToday(adminId: string): Promise<number> {
  const { rows } = await pool.query<{ n: number }>(
    `SELECT COUNT(*)::int AS n FROM assistant_log
      WHERE admin_id = $1 AND kind = 'question' AND created_at > NOW() - INTERVAL '24 hours'`,
    [adminId],
  );
  return rows[0]?.n ?? 0;
}

async function getOrCreateConversation(anthropic: Anthropic, adminId: string, conversationPublicId: string | undefined, firstText: string, modelOverride?: string) {
  let renewed = false;
  if (conversationPublicId) {
    const { rows } = await pool.query<{ id: number; public_id: string; session_id: string }>(
      `SELECT id, public_id, session_id FROM assistant_conversations WHERE public_id = $1 AND admin_id = $2`,
      [conversationPublicId, adminId],
    );
    if (rows[0]) {
      // Si el asistente se actualizó desde que nació esta conversación, se abre una nueva.
      renewed = await isSessionOutdated(anthropic.beta, rows[0].session_id, config.ASSISTANT_AGENT_ID!);
      if (!renewed) return { ...rows[0], isNew: false, renewed };
    }
  }
  const session = await anthropic.beta.sessions.create({
    // modelOverride: solo para comparar modelos (evals); en uso normal el modelo es el del agente.
    agent: modelOverride
      ? { type: 'agent_with_overrides', id: config.ASSISTANT_AGENT_ID!, model: { id: modelOverride } }
      : config.ASSISTANT_AGENT_ID!,
    environment_id: config.ASSISTANT_ENVIRONMENT_ID!,
    title: firstText.slice(0, 80),
    // Tope duro por conversación, en centavos de USD como string entero (ver doc de budgets).
    budget: { type: 'limit', max_list_cost: { amount: String(Math.round(config.ASSISTANT_SESSION_BUDGET_USD * 100)), currency: 'USD' } },
    metadata: { origen: 'panel-admin', entorno: config.NODE_ENV },
    // El código de la rama desplegada, para que el asistente valide cómo funciona algo de verdad.
    // Solo lectura: el agente tiene read/glob/grep y nada más (ver asistente-setup.ts).
    ...(config.ASSISTANT_GITHUB_TOKEN ? {
      resources: [{
        type: 'github_repository' as const,
        url: config.ASSISTANT_REPO_URL,
        authorization_token: config.ASSISTANT_GITHUB_TOKEN,
        mount_path: REPO_MOUNT_PATH,
        checkout: { type: 'branch' as const, name: config.ASSISTANT_REPO_BRANCH },
      }],
    } : {}),
  });
  const { rows } = await pool.query<{ id: number; public_id: string; session_id: string }>(
    `INSERT INTO assistant_conversations (admin_id, session_id, title) VALUES ($1, $2, $3)
     RETURNING id, public_id, session_id`,
    [adminId, session.id, firstText.slice(0, 80)],
  );
  return { ...rows[0], isNew: true, renewed };
}

async function runTool(name: string, input: unknown, role?: string): Promise<{ text: string; isError: boolean }> {
  const tool = toolsByName.get(name);
  if (!tool) return { text: `Herramienta desconocida: ${name}`, isError: true };
  try {
    const result = await tool.run(input, { role });
    return { text: truncateForModel(JSON.stringify(result)), isError: false };
  } catch (err) {
    // El error va al modelo (para que explique o reintente distinto), nunca el stack.
    const msg = err instanceof Error ? err.message : String(err);
    return { text: `La consulta falló: ${msg.slice(0, 300)}`, isError: true };
  }
}

export interface ConversationMessage {
  role: 'user' | 'assistant';
  text: string;
  tools?: string[];
  tickets?: AssistantTicket[];
}

/**
 * Reconstruye una conversación desde el historial de su sesión en Managed Agents (para que al
 * recargar el panel se vea lo hablado). Es una LECTURA de eventos: no llama al modelo ni gasta
 * tokens. Solo el admin dueño de la conversación puede leerla. Devuelve null si no es suya.
 */
export async function getConversationMessages(adminId: string, conversationPublicId: string): Promise<ConversationMessage[] | null> {
  const anthropic = getClient();
  const { rows } = await pool.query<{ session_id: string }>(
    `SELECT session_id FROM assistant_conversations WHERE public_id = $1 AND admin_id = $2`,
    [conversationPublicId, adminId],
  );
  const sessionId = rows[0]?.session_id;
  if (!sessionId) return null;
  const out: ConversationMessage[] = [];
  const textOf = (content: Array<{ type: string }>) =>
    content.filter((b) => b.type === 'text').map((b) => ('text' in b ? String((b as { text: string }).text) : '')).join('');
  for await (const ev of anthropic.beta.sessions.events.list(sessionId)) {
    if (ev.type === 'user.message') {
      out.push({ role: 'user', text: textOf(ev.content) });
    } else if (ev.type === 'agent.custom_tool_use' || ev.type === 'agent.tool_use' || ev.type === 'agent.message') {
      let last = out[out.length - 1];
      if (!last || last.role !== 'assistant') { last = { role: 'assistant', text: '', tools: [] }; out.push(last); }
      if (ev.type !== 'agent.message') {
        last.tools!.push(ev.name);
        const ticket = ev.type === 'agent.custom_tool_use' && ev.name === 'armar_ticket'
          ? ticketFrom(ev.id, ev.input, new Date(ev.processed_at ?? Date.now())) : null;
        if (ticket) (last.tickets ??= []).push(ticket);
      }
      else {
        const text = hideCode(textOf(ev.content));
        last.text = last.text ? `${last.text}\n\n${text}` : text;
      }
    }
  }
  // Los que ya se subieron a Trello se muestran con su link, no con el botón.
  const tickets = out.flatMap((m) => m.tickets ?? []);
  if (tickets.length) {
    const { rows: subidos } = await pool.query<{ ticket_id: string; trello_url: string; code: string | null }>(
      `SELECT ticket_id, trello_url, code FROM assistant_tickets WHERE ticket_id = ANY($1::text[]) AND trello_url IS NOT NULL`,
      [tickets.map((t) => t.id)],
    );
    const porId = new Map(subidos.map((r) => [r.ticket_id, r]));
    for (const t of tickets) {
      t.trelloUrl = porId.get(t.id)?.trello_url;
      t.trelloCode = porId.get(t.id)?.code ?? undefined;
    }
  }
  return out;
}

/** Un ticket de la conversación, tal como lo vio el admin (para subirlo a Trello). */
export async function findSessionTicket(sessionId: string, ticketId: string): Promise<AssistantTicket | null> {
  for await (const ev of getClient().beta.sessions.events.list(sessionId, { types: ['agent.custom_tool_use'] })) {
    if (ev.type === 'agent.custom_tool_use' && ev.id === ticketId && ev.name === 'armar_ticket') {
      return ticketFrom(ev.id, ev.input, new Date(ev.processed_at ?? Date.now()));
    }
  }
  return null;
}

const TURN_TIMEOUT_MS = 3 * 60_000;
export const REPO_MOUNT_PATH = '/workspace/repo';
// Herramientas integradas que el agente puede usar (solo lectura del repo montado). Cualquier otra
// que pida confirmación se niega: nadie está mirando para aprobarla.
const READ_ONLY_BUILTINS = new Set(['read', 'glob', 'grep']);

/**
 * Ejecuta un turno: manda la pregunta y va emitiendo eventos (texto en vivo, herramientas usadas)
 * hasta que el agente termina. `emit` lo provee la ruta (SSE hacia el navegador del admin).
 */
export async function runAssistantTurn(params: {
  adminId: string;
  /** Rol del admin que pregunta: algunos datos son solo para super_admin. */
  role?: string;
  conversationId?: string;
  text: string;
  emit: (ev: AssistantStreamEvent) => void;
  signal?: AbortSignal;
  modelOverride?: string;
}): Promise<void> {
  const anthropic = getClient();
  if ((await questionsToday(params.adminId)) >= config.ASSISTANT_DAILY_QUESTIONS) {
    throw new AssistantError(429, `Llegaste al límite de ${config.ASSISTANT_DAILY_QUESTIONS} preguntas en 24 horas.`);
  }
  const conv = await getOrCreateConversation(anthropic, params.adminId, params.conversationId, params.text, params.modelOverride);
  params.emit({ type: 'conversation', id: conv.public_id });
  if (conv.renewed) params.emit({ type: 'renewed' });
  await log(conv.id, params.adminId, 'question', null, { texto: params.text.slice(0, 2000) });
  await pool.query(`UPDATE assistant_conversations SET last_message_at = NOW() WHERE id = $1`, [conv.id]);

  const sessionId = conv.session_id;
  // Un turno anterior cortado a la mitad deja la sesión esperando y rechaza mensajes nuevos.
  if (!conv.isNew && (await releaseStuckSession(anthropic.beta.sessions.events, sessionId))) {
    await log(conv.id, params.adminId, 'error', null, { error: 'turno anterior interrumpido: se destrabó la conversación' });
  }
  const answered = new Set<string>();
  // Texto en vivo acumulado por mensaje: el filtro necesita verlo entero, no pedazo por pedazo.
  const drafts = new Map<string, string>();
  const deadline = Date.now() + TURN_TIMEOUT_MS;

  const handleToolUse = async (id: string, name: string, input: unknown) => {
    if (answered.has(id)) return;
    answered.add(id);
    params.emit({ type: 'tool', name });
    const result = await runTool(name, input, params.role);
    if (name === 'armar_ticket' && !result.isError) {
      const ticket = ticketFrom(id, input, new Date());
      if (ticket) params.emit({ type: 'ticket', ...ticket });
    }
    await log(conv.id, params.adminId, 'tool', name, { input, error: result.isError ? result.text : undefined });
    await anthropic.beta.sessions.events.send(sessionId, {
      events: [{
        type: 'user.custom_tool_result',
        custom_tool_use_id: id,
        content: [{ type: 'text', text: result.text }],
        is_error: result.isError,
      }],
    });
  };

  let sent = false;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (Date.now() > deadline || params.signal?.aborted) break;
    // Stream-first: se abre antes de mandar el mensaje.
    const stream = await anthropic.beta.sessions.events.stream(sessionId, { event_deltas: ['agent.message'] });
    if (!sent) {
      await anthropic.beta.sessions.events.send(sessionId, {
        events: [{ type: 'user.message', content: [{ type: 'text', text: params.text }] }],
      });
      sent = true;
    } else {
      // Reconexión: consolidar con el historial y responder herramientas que quedaron pendientes.
      const resolved = new Set<string>();
      const pending: Array<{ id: string; name: string; input: unknown }> = [];
      for await (const ev of anthropic.beta.sessions.events.list(sessionId)) {
        if (ev.type === 'user.custom_tool_result') resolved.add(ev.custom_tool_use_id);
        if (ev.type === 'agent.custom_tool_use') pending.push({ id: ev.id, name: ev.name, input: ev.input });
      }
      for (const p of pending) if (!resolved.has(p.id)) await handleToolUse(p.id, p.name, p.input);
    }

    let finished = false;
    for await (const ev of stream) {
      if (params.signal?.aborted || Date.now() > deadline) break;
      if (ev.type === 'event_delta' && ev.delta.type === 'content_delta' && ev.delta.content.type === 'text') {
        const draft = (drafts.get(ev.event_id) ?? '') + ev.delta.content.text;
        drafts.set(ev.event_id, draft);
        // Reemplaza lo mostrado de ese mensaje con la versión filtrada.
        params.emit({ type: 'message', id: ev.event_id, text: hideCode(draft) });
      } else if (ev.type === 'agent.message') {
        const text = ev.content.filter((b) => b.type === 'text').map((b) => ('text' in b ? b.text : '')).join('');
        params.emit({ type: 'message', id: ev.id, text: hideCode(text) });
      } else if (ev.type === 'agent.custom_tool_use') {
        await handleToolUse(ev.id, ev.name, ev.input);
      } else if (ev.type === 'agent.tool_use') {
        // Lectura del código (read/glob/grep): solo se informa al admin que está revisando el código.
        params.emit({ type: 'tool', name: ev.name });
        if (ev.evaluated_permission === 'ask') {
          await anthropic.beta.sessions.events.send(sessionId, {
            events: [{ type: 'user.tool_confirmation', tool_use_id: ev.id, result: READ_ONLY_BUILTINS.has(ev.name) ? 'allow' : 'deny' }],
          });
        }
      } else if (ev.type === 'session.error') {
        await log(conv.id, params.adminId, 'error', null, { error: ev.error });
      } else if (ev.type === 'session.status_idle') {
        if (ev.stop_reason.type === 'requires_action') continue;
        if (ev.stop_reason.type === 'budget_reached') {
          params.emit({ type: 'error', message: 'Esta conversación llegó a su tope de gasto. Empezá una nueva para seguir.' });
        } else if (ev.stop_reason.type === 'refusal') {
          params.emit({ type: 'error', message: 'El asistente no pudo responder esa pregunta.' });
        } else if (ev.stop_reason.type === 'retries_exhausted') {
          params.emit({ type: 'error', message: 'El servicio de IA no respondió. Probá de nuevo en un rato.' });
        }
        finished = true;
        break;
      } else if (ev.type === 'session.status_terminated') {
        params.emit({ type: 'error', message: 'La conversación terminó. Empezá una nueva.' });
        finished = true;
        break;
      }
    }
    if (finished) {
      params.emit({ type: 'done' });
      return;
    }
  }
  params.emit({ type: 'error', message: 'La respuesta tardó demasiado. Probá de nuevo o hacé una pregunta más acotada.' });
}
