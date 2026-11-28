import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTrelloCard, renameTrelloCard, TrelloError, MAX_DESC } from '../src/assistant/trelloClient.ts';

const creds = { key: 'CLAVE', token: 'SECRETO', listId: 'lista1' };
const responde = (status: number, body: unknown) => {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fn = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(JSON.stringify(body), { status });
  }) as unknown as typeof fetch;
  return { fn, calls };
};
const falla = async (fn: typeof fetch) => {
  try { await createTrelloCard(creds, { name: 't', desc: 'd' }, fn); } catch (e) { return e as TrelloError; }
  throw new Error('tenía que fallar');
};

test('crea la tarjeta en la lista configurada y devuelve su link', async () => {
  const { fn, calls } = responde(200, { id: 'c1', idShort: 7, shortUrl: 'https://trello.com/c/abc' });
  assert.deepEqual(await createTrelloCard(creds, { name: '[BUG] X', desc: 'detalle' }, fn), { id: 'c1', url: 'https://trello.com/c/abc', numero: 7 });
  assert.deepEqual(JSON.parse(calls[0].init.body as string), { idList: 'lista1', name: '[BUG] X', desc: 'detalle', pos: 'top' });
});

test('🔴 la clave y el token van en el encabezado, nunca en la dirección ni en el cuerpo', async () => {
  const { fn, calls } = responde(200, { id: 'c1', idShort: 1, url: 'https://trello.com/c/abc' });
  await createTrelloCard(creds, { name: 't', desc: 'd' }, fn);
  assert.doesNotMatch(calls[0].url, /CLAVE|SECRETO/);
  assert.doesNotMatch(calls[0].init.body as string, /CLAVE|SECRETO/);
  assert.match((calls[0].init.headers as Record<string, string>).Authorization, /oauth_consumer_key="CLAVE", oauth_token="SECRETO"/);
});

test('si Trello no manda el número, la tarjeta creada se confirma igual (sin identificador)', async () => {
  const card = await createTrelloCard(creds, { name: 't', desc: 'd' }, responde(200, { id: 'c1', url: 'https://trello.com/c/abc' }).fn);
  assert.equal(card.id, 'c1');
  assert.equal(card.numero, undefined);
});

test('renombra la tarjeta sin poner las credenciales en la dirección', async () => {
  const { fn, calls } = responde(200, {});
  await renameTrelloCard(creds, 'c1', 'BUG-7 · X', fn);
  assert.equal(calls[0].url, 'https://api.trello.com/1/cards/c1');
  assert.equal(calls[0].init.method, 'PUT');
  assert.deepEqual(JSON.parse(calls[0].init.body as string), { name: 'BUG-7 · X' });
  await assert.rejects(renameTrelloCard(creds, 'c1', 'x', responde(401, {}).fn), TrelloError);
});

test('una descripción enorme se recorta al tope de Trello', async () => {
  const { fn, calls } = responde(200, { id: 'c1', idShort: 1, url: 'https://trello.com/c/abc' });
  await createTrelloCard(creds, { name: 't', desc: 'x'.repeat(MAX_DESC + 500) }, fn);
  assert.equal(JSON.parse(calls[0].init.body as string).desc.length, MAX_DESC);
});

test('cada falla tiene un mensaje claro y sin secretos', async () => {
  for (const [status, pista] of [[401, /credenciales/], [404, /lista/], [429, /minuto/], [400, /error 400/]] as const) {
    const e = await falla(responde(status, { message: 'SECRETO' }).fn);
    assert.match(e.message, pista);
    assert.doesNotMatch(e.message, /SECRETO/);
    assert.equal(e.incierta, false);
  }
});

test('si no se sabe si se creó (corte, error del servidor o respuesta rara), pide revisar el tablero', async () => {
  const sinRed = (async () => { throw new Error('sin red'); }) as unknown as typeof fetch;
  for (const fn of [sinRed, responde(500, {}).fn, responde(200, {}).fn, responde(200, { id: 'c', idShort: 1, url: 'https://otro.sitio/x' }).fn]) {
    const e = await falla(fn);
    assert.equal(e.incierta, true);
    assert.match(e.message, /Revisá el tablero/);
  }
});
