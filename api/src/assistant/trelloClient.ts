// Crear una tarjeta en Trello (sin base ni config: testeado en trelloClient.test.ts).
//
// Es lo único que el asistente escribe afuera, y solo cuando el admin lo confirma con el botón. Las
// credenciales viajan en el encabezado Authorization, nunca en la dirección (quedaría en logs).

export interface TrelloCredentials { key: string; token: string; listId: string }
export interface TrelloCard { id: string; url: string; numero?: number }

/** Falla con un mensaje para el admin. `incierta` = no se sabe si la tarjeta llegó a crearse. */
export class TrelloError extends Error {
  constructor(message: string, public incierta = false) {
    super(message);
    this.name = 'TrelloError';
  }
}

const TIMEOUT_MS = 15_000;
// Tope de Trello para la descripción de una tarjeta (16.384), con margen.
export const MAX_DESC = 16_000;
const REVISAR = 'No pude confirmar si la tarjeta se creó. Revisá el tablero antes de volver a intentar.';

const headers = (creds: TrelloCredentials): Record<string, string> => ({
  Authorization: `OAuth oauth_consumer_key="${creds.key}", oauth_token="${creds.token}"`,
  'Content-Type': 'application/json',
  Accept: 'application/json',
});

export async function createTrelloCard(
  creds: TrelloCredentials, card: { name: string; desc: string }, fetchFn: typeof fetch = fetch,
): Promise<TrelloCard> {
  let res: Response;
  try {
    res = await fetchFn('https://api.trello.com/1/cards', {
      method: 'POST',
      headers: headers(creds),
      body: JSON.stringify({ idList: creds.listId, name: card.name, desc: card.desc.slice(0, MAX_DESC), pos: 'top' }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new TrelloError(REVISAR, true);
  }
  if (!res.ok) {
    if (res.status === 401 || res.status === 403) throw new TrelloError('Trello rechazó las credenciales. Avisale al equipo de desarrollo.');
    if (res.status === 404) throw new TrelloError('Trello no encontró la lista donde van los tickets. Avisale al equipo de desarrollo.');
    if (res.status === 429) throw new TrelloError('Trello está recibiendo demasiados pedidos. Probá de nuevo en un minuto.');
    if (res.status >= 500) throw new TrelloError(REVISAR, true);
    throw new TrelloError(`Trello no aceptó la tarjeta (error ${res.status}). Copiala a mano y avisale al equipo.`);
  }
  const data = (await res.json().catch(() => null)) as { id?: string; idShort?: number; url?: string; shortUrl?: string } | null;
  const url = data?.shortUrl ?? data?.url;
  if (!data?.id || !url?.startsWith('https://trello.com/')) throw new TrelloError(REVISAR, true);
  return { id: data.id, url, numero: data.idShort };
}

/** Le pone el nombre final (con el identificador) a una tarjeta ya creada. */
export async function renameTrelloCard(
  creds: TrelloCredentials, cardId: string, name: string, fetchFn: typeof fetch = fetch,
): Promise<void> {
  const res = await fetchFn(`https://api.trello.com/1/cards/${encodeURIComponent(cardId)}`, {
    method: 'PUT', headers: headers(creds), body: JSON.stringify({ name }), signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new TrelloError(`Trello no dejó renombrar la tarjeta (error ${res.status}).`);
}
