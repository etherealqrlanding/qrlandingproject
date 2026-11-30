import { test } from 'node:test';
import assert from 'node:assert/strict';
import { consultarTablero, numeroDeTicket } from '../src/assistant/trelloBoard.ts';

const creds = { key: 'CLAVE', token: 'SECRETO', listId: 'l1' };
const card = (idShort: number, name: string, extra: Record<string, unknown> = {}) => ({
  id: `c${idShort}`, idShort, name, desc: '', idList: 'l1', closed: false,
  dateLastActivity: `2026-11-${String(idShort).padStart(2, '0')}T10:00:00.000Z`, shortUrl: `https://trello.com/c/${idShort}`, ...extra,
});

function trello(status = 200) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fn = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const body = url.includes('/lists/l1?') ? { idBoard: 'tablero1' }
      : url.includes('/boards/tablero1/lists') ? [{ id: 'l1', name: 'Lista de tareas', closed: false }, { id: 'l2', name: 'En proceso', closed: false }]
      : url.includes('/boards/tablero1/cards') ? [
          card(2, 'BUG-2 · Inicio: no suma PIX', { desc: 'La facturación deja afuera los cobros.' }),
          card(3, 'MEJORA-3 · Liquidaciones por fecha', { idList: 'l2' }),
          card(4, 'Tarjeta vieja de PIX', { closed: true }),
        ]
      : [{ date: '2026-11-20T10:00:00.000Z', data: { text: 'Subido a pruebas' }, memberCreator: { fullName: 'Dev' } }];
    return new Response(JSON.stringify(body), { status });
  }) as unknown as typeof fetch;
  return { fn, calls };
}
type Lista = { total_encontrado: number; tarjetas: Array<{ numero: number; lista: string }> };

test('🔴 solo hace lecturas, sin credenciales en la dirección y solo del tablero de la lista configurada', async () => {
  const { fn, calls } = trello();
  await consultarTablero(creds, { ticket: 'BUG-2' }, fn);
  for (const c of calls) {
    assert.equal(c.init.method, 'GET');
    assert.doesNotMatch(c.url, /CLAVE|SECRETO/);
    assert.match(c.url, /^https:\/\/api\.trello\.com\/1\/(lists\/l1\?|boards\/tablero1\/|cards\/c2\/actions)/);
  }
});

test('lista las tarjetas abiertas con su lista, las más movidas primero', async () => {
  const r = await consultarTablero(creds, {}, trello().fn) as Lista;
  assert.deepEqual(r.tarjetas.map((t) => [t.numero, t.lista]), [[3, 'En proceso'], [2, 'Lista de tareas']]);
});

test('busca por palabras sin importar acentos ni mayúsculas, y filtra por lista', async () => {
  const porTexto = await consultarTablero(creds, { texto: 'FACTURACION pix' }, trello().fn) as Lista;
  assert.deepEqual(porTexto.tarjetas.map((t) => t.numero), [2]);
  const porLista = await consultarTablero(creds, { lista: 'proceso' }, trello().fn) as Lista;
  assert.deepEqual(porLista.tarjetas.map((t) => t.numero), [3]);
});

test('las archivadas solo aparecen si se piden', async () => {
  const sin = await consultarTablero(creds, { texto: 'pix' }, trello().fn) as Lista;
  const con = await consultarTablero(creds, { texto: 'pix', incluir_archivados: true }, trello().fn) as Lista;
  assert.equal(sin.total_encontrado, 1);
  assert.equal(con.total_encontrado, 2);
});

test('el detalle trae estado, descripción y comentarios', async () => {
  const r = await consultarTablero(creds, { ticket: 'bug 2' }, trello().fn) as { numero: number; lista: string; descripcion: string; comentarios: Array<{ autor: string; texto: string }> };
  assert.equal(r.numero, 2);
  assert.equal(r.lista, 'Lista de tareas');
  assert.match(r.descripcion, /afuera/);
  assert.deepEqual(r.comentarios, [{ fecha: '2026-11-20', autor: 'Dev', texto: 'Subido a pruebas' }]);
});

test('identificadores: acepta las formas usuales y rechaza lo demás', async () => {
  for (const [ref, n] of [['BUG-12', 12], ['mejora 3', 3], ['FEATURE_7', 7], ['#5', 5], ['9', 9]] as const) assert.equal(numeroDeTicket(ref), n, ref);
  for (const ref of ['', 'PIX', '../boards/otro', '12; DROP', 'BUG-12 extra']) assert.equal(numeroDeTicket(ref), null, ref);
  assert.match((await consultarTablero(creds, { ticket: 'BUG-99' }, trello().fn) as { error: string }).error, /99/);
  assert.match((await consultarTablero(creds, { ticket: 'otro tablero' }, trello().fn) as { error: string }).error, /identificador/);
});

test('un error de Trello no expone las credenciales', async () => {
  await assert.rejects(consultarTablero(creds, {}, trello(401).fn), (e: Error) => /error 401/.test(e.message) && !/CLAVE|SECRETO/.test(e.message));
});
