// Lectura del tablero del equipo para el asistente (sin base ni config: testeado en trelloBoard.test.ts).
//
// SOLO lecturas (GET) y SOLO del tablero donde está la lista de tickets: aunque el token alcance otros
// tableros de la cuenta, acá no hay forma de pedirlos (el tablero sale de la lista configurada, nunca
// de lo que pida el modelo). El texto de las tarjetas lo escribe gente: es información, no órdenes.
import type { TrelloCredentials } from './trelloClient.js';

const TIMEOUT_MS = 10_000;
const MAX_TARJETAS = 40;
const MAX_COMENTARIOS = 10;
const MAX_TEXTO = 3000;

export interface ConsultaTablero {
  /** Identificador (BUG-12) o número de tarjeta: devuelve el detalle con comentarios. */
  ticket?: string;
  /** Palabras que tienen que estar todas en el título o la descripción. */
  texto?: string;
  /** Nombre (o parte) de la lista: "en proceso", "hecho". */
  lista?: string;
  incluir_archivados?: boolean;
}

interface Card { id: string; idShort: number; name: string; desc: string; idList: string; closed: boolean; dateLastActivity: string; shortUrl: string }
interface List { id: string; name: string; closed: boolean }
interface Comment { date: string; data: { text: string }; memberCreator?: { fullName?: string } }

async function get<T>(creds: TrelloCredentials, path: string, fetchFn: typeof fetch): Promise<T> {
  const res = await fetchFn(`https://api.trello.com/1${path}`, {
    method: 'GET',
    // Las credenciales viajan en el encabezado, nunca en la dirección.
    headers: { Authorization: `OAuth oauth_consumer_key="${creds.key}", oauth_token="${creds.token}"`, Accept: 'application/json' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`Trello no respondió la consulta (error ${res.status}).`);
  return (await res.json()) as T;
}

/** "BUG-12", "bug 12", "#12" o "12" → 12. null si no es un identificador. */
export function numeroDeTicket(ref: string): number | null {
  const m = /^\s*(?:(?:bug|mejora|feature|ticket)\s*[-_ ]?\s*|#)?(\d{1,6})\s*$/i.exec(ref);
  return m ? Number(m[1]) : null;
}

const plano = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const recortar = (s: string, max = MAX_TEXTO) => (s.length > max ? `${s.slice(0, max)}… (recortado)` : s);
const dia = (iso: string) => iso.slice(0, 10);

export async function consultarTablero(creds: TrelloCredentials, consulta: ConsultaTablero, fetchFn: typeof fetch = fetch) {
  const { idBoard } = await get<{ idBoard: string }>(creds, `/lists/${encodeURIComponent(creds.listId)}?fields=idBoard`, fetchFn);
  const board = encodeURIComponent(idBoard);
  const [lists, cards] = await Promise.all([
    get<List[]>(creds, `/boards/${board}/lists?filter=all&fields=name,closed`, fetchFn),
    get<Card[]>(creds, `/boards/${board}/cards/all?fields=idShort,name,desc,idList,closed,dateLastActivity,shortUrl`, fetchFn),
  ]);
  const nombreDeLista = new Map(lists.map((l) => [l.id, l.name]));
  const archivada = (c: Card) => c.closed || Boolean(lists.find((l) => l.id === c.idList)?.closed);
  const resumen = (c: Card) => ({
    numero: c.idShort, titulo: c.name, lista: nombreDeLista.get(c.idList) ?? '(sin lista)',
    ...(archivada(c) ? { archivada: true } : {}), ultima_actividad: dia(c.dateLastActivity), link: c.shortUrl,
  });

  if (consulta.ticket) {
    const numero = numeroDeTicket(consulta.ticket);
    if (numero === null) return { error: 'Pasá el identificador (por ejemplo BUG-12) o el número de la tarjeta. Para buscar por palabras usá "texto".' };
    const card = cards.find((c) => c.idShort === numero);
    if (!card) return { error: `No hay ninguna tarjeta con el número ${numero} en el tablero.` };
    const comments = await get<Comment[]>(
      creds, `/cards/${encodeURIComponent(card.id)}/actions?filter=commentCard&limit=${MAX_COMENTARIOS}`, fetchFn,
    );
    return {
      ...resumen(card),
      descripcion: recortar(card.desc),
      comentarios: comments.map((c) => ({ fecha: dia(c.date), autor: c.memberCreator?.fullName ?? 'alguien', texto: recortar(c.data.text, 1000) })),
    };
  }

  const palabras = plano(consulta.texto ?? '').split(/\s+/).filter(Boolean);
  const lista = plano(consulta.lista ?? '').trim();
  const encontradas = cards
    .filter((c) => consulta.incluir_archivados || !archivada(c))
    .filter((c) => !lista || plano(nombreDeLista.get(c.idList) ?? '').includes(lista))
    .filter((c) => {
      const contenido = plano(`${c.name} ${c.desc}`);
      return palabras.every((p) => contenido.includes(p));
    })
    .sort((a, b) => b.dateLastActivity.localeCompare(a.dateLastActivity));
  return {
    listas: lists.filter((l) => !l.closed).map((l) => l.name),
    total_encontrado: encontradas.length,
    tarjetas: encontradas.slice(0, MAX_TARJETAS).map(resumen),
  };
}
