// Subir a Trello un ticket del asistente, una sola vez, cuando el admin lo confirma.
//
// El contenido NO lo manda el navegador: se vuelve a leer de la conversación, así la tarjeta es
// exactamente lo que el admin vio. La fila en assistant_tickets se reserva antes de llamar a Trello
// (ticket_id único): dos clics o dos pestañas no crean dos tarjetas.
import { pool } from '../db.js';
import { TrelloError, type TrelloCard } from './trelloClient.js';
import { codedTitle } from './ticket.js';

export class UploadError extends Error {
  constructor(public status: number, message: string) {
    super(message);
    this.name = 'UploadError';
  }
}

export interface UploadDeps {
  /** El ticket tal como lo ve el admin, leído de la sesión del agente. */
  findTicket: (sessionId: string, ticketId: string) => Promise<{ titulo: string; cuerpo: string } | null>;
  createCard: (card: { name: string; desc: string }) => Promise<TrelloCard>;
  renameCard: (cardId: string, name: string) => Promise<void>;
}

export interface UploadResult { url: string; code: string | null; yaExistia: boolean }

export async function uploadTicket(
  deps: UploadDeps, input: { adminId: string; adminName: string; conversationPublicId: string; ticketId: string },
): Promise<UploadResult> {
  const { rows: [conv] } = await pool.query<{ id: number; session_id: string }>(
    `SELECT id, session_id FROM assistant_conversations WHERE public_id = $1 AND admin_id = $2`,
    [input.conversationPublicId, input.adminId],
  );
  if (!conv) throw new UploadError(404, 'Conversación no encontrada.');
  const ticket = await deps.findTicket(conv.session_id, input.ticketId);
  if (!ticket) throw new UploadError(404, 'No encontré ese ticket en la conversación.');

  // Una reserva sin link con más de 2 minutos quedó de un reinicio a mitad de camino: se libera.
  await pool.query(
    `DELETE FROM assistant_tickets WHERE ticket_id = $1 AND trello_url IS NULL AND created_at < NOW() - INTERVAL '2 minutes'`,
    [input.ticketId],
  );
  const claim = await pool.query<{ id: number }>(
    `INSERT INTO assistant_tickets (ticket_id, conversation_id, admin_id, title) VALUES ($1, $2, $3, $4)
     ON CONFLICT (ticket_id) DO NOTHING RETURNING id`,
    [input.ticketId, conv.id, input.adminId, ticket.titulo],
  );
  if (!claim.rows[0]) {
    const { rows: [prev] } = await pool.query<{ trello_url: string | null; code: string | null }>(
      `SELECT trello_url, code FROM assistant_tickets WHERE ticket_id = $1`, [input.ticketId],
    );
    if (prev?.trello_url) return { url: prev.trello_url, code: prev.code, yaExistia: true };
    throw new UploadError(409, 'Ese ticket ya se está cargando. Esperá unos segundos.');
  }

  let card: TrelloCard;
  try {
    card = await deps.createCard({ name: ticket.titulo, desc: `${ticket.cuerpo}\n\n_Subido desde el panel por ${input.adminName}._` });
  } catch (err) {
    await pool.query(`DELETE FROM assistant_tickets WHERE id = $1`, [claim.rows[0].id]);
    if (err instanceof TrelloError) throw new UploadError(502, err.message);
    throw err;
  }
  // La tarjeta ya existe: si el renombre falla, el identificador igual vale (es su número en Trello).
  const { code, name } = card.numero ? codedTitle(ticket.titulo, card.numero) : { code: null, name: ticket.titulo };
  if (code) {
    await deps.renameCard(card.id, name).catch((e) => console.error(`[asistente] no se pudo renombrar la tarjeta ${code}`, (e as Error).message));
  }
  await pool.query(
    `UPDATE assistant_tickets SET trello_card_id = $2, trello_url = $3, code = $4, title = $5 WHERE id = $1`,
    [claim.rows[0].id, card.id, card.url, code, name],
  );
  return { url: card.url, code, yaExistia: false };
}
