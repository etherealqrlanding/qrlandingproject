// Asistente IA del panel (fase 1: solo lectura). Solo super_admin y admin.
//
// POST /api/admin/assistant/chat   → responde por SSE (texto en vivo, herramientas usadas, fin)
// GET  /api/admin/assistant/status → si está configurado en este entorno
// GET  /api/admin/assistant/conversations → últimas conversaciones del admin
// POST /api/admin/assistant/conversations/:id/tickets/:ticketId/trello → sube un ticket (confirmado)
import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../../db.js';
import { requireRole } from '../../middleware/requireAdmin.js';
import { runAssistantTurn, assistantConfigured, getConversationMessages, findSessionTicket, assistantModel, AssistantError, type AssistantStreamEvent } from '../../assistant/session.js';
import { createTrelloCard, renameTrelloCard, type TrelloCredentials } from '../../assistant/trelloClient.js';
import { uploadTicket, UploadError } from '../../assistant/ticketUpload.js';
import { config } from '../../config.js';

export const adminAssistantRouter = Router();
adminAssistantRouter.use(requireRole('super_admin', 'admin'));

function trelloCredentials(): TrelloCredentials | null {
  const { TRELLO_API_KEY: key, TRELLO_TOKEN: token, TRELLO_LIST_ID: listId } = config;
  return key && token && listId ? { key, token, listId } : null;
}

adminAssistantRouter.get('/status', async (_req, res, next) => {
  try {
    res.json({ data: { configured: assistantConfigured(), trello: Boolean(trelloCredentials()), model: await assistantModel() } });
  } catch (err) { next(err); }
});

// Solo se llega acá cuando el admin aprieta "Subir a Trello" y confirma: el agente no puede llamarlo.
adminAssistantRouter.post('/conversations/:id/tickets/:ticketId/trello', async (req, res, next) => {
  try {
    const ids = z.object({ id: z.string().uuid(), ticketId: z.string().regex(/^[A-Za-z0-9_]{5,80}$/) }).safeParse(req.params);
    if (!ids.success) return res.status(400).json({ error: 'ID inválido' });
    const trello = trelloCredentials();
    if (!assistantConfigured() || !trello) return res.status(503).json({ error: 'La carga a Trello no está configurada en este entorno.' });
    const result = await uploadTicket(
      {
        findTicket: findSessionTicket,
        createCard: (card) => createTrelloCard(trello, card),
        renameCard: (cardId, name) => renameTrelloCard(trello, cardId, name),
      },
      {
        adminId: req.admin!.id, adminName: req.admin!.full_name || 'un administrador',
        conversationPublicId: ids.data.id, ticketId: ids.data.ticketId,
      },
    );
    res.json({ data: result });
  } catch (err) {
    if (err instanceof UploadError) return res.status(err.status).json({ error: err.message });
    next(err);
  }
});

adminAssistantRouter.get('/conversations', async (req, res, next) => {
  try {
    const { rows } = await pool.query(
      `SELECT public_id AS id, title, created_at, last_message_at
         FROM assistant_conversations WHERE admin_id = $1
        ORDER BY last_message_at DESC LIMIT 20`,
      [req.admin!.id],
    );
    res.json({ data: rows });
  } catch (err) { next(err); }
});

// Mensajes de una conversación (para reabrirla al recargar el panel). Lee el historial de la
// sesión en Managed Agents: no llama al modelo, no gasta tokens.
adminAssistantRouter.get('/conversations/:id/messages', async (req, res, next) => {
  try {
    if (!z.string().uuid().safeParse(req.params.id).success) return res.status(400).json({ error: 'ID inválido' });
    if (!assistantConfigured()) return res.status(503).json({ error: 'El asistente no está configurado.' });
    const messages = await getConversationMessages(req.admin!.id, req.params.id);
    if (!messages) return res.status(404).json({ error: 'Conversación no encontrada' });
    res.json({ data: messages });
  } catch (err) { next(err); }
});

const chatSchema = z.object({
  message: z.string().trim().min(1).max(4000),
  conversation_id: z.string().uuid().optional(),
});

adminAssistantRouter.post('/chat', async (req, res) => {
  const parsed = chatSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Mensaje inválido.' });
  if (!assistantConfigured()) return res.status(503).json({ error: 'El asistente todavía no está configurado en este entorno.' });

  // SSE: el navegador va pintando la respuesta a medida que llega.
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();

  const abort = new AbortController();
  req.on('close', () => abort.abort());
  const emit = (ev: AssistantStreamEvent) => {
    if (!res.writableEnded) res.write(`data: ${JSON.stringify(ev)}\n\n`);
  };
  const heartbeat = setInterval(() => { if (!res.writableEnded) res.write(': ping\n\n'); }, 15_000);

  try {
    await runAssistantTurn({
      adminId: req.admin!.id,
      role: req.admin!.role,
      conversationId: parsed.data.conversation_id,
      text: parsed.data.message,
      emit,
      signal: abort.signal,
    });
  } catch (err) {
    const message = err instanceof AssistantError ? err.message : 'El asistente tuvo un problema. Probá de nuevo.';
    if (!(err instanceof AssistantError)) console.error('[asistente] error en el turno', err);
    emit({ type: 'error', message });
  } finally {
    clearInterval(heartbeat);
    res.end();
  }
});
