import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isRetryableEmailError, withEmailRetry } from '../src/services/emailRetry.ts';

const noSleep = async () => {};

test('transitorios: 429, 5xx, rate limit de Resend, cortes de red y SMTP 4xx se reintentan', () => {
  assert.equal(isRetryableEmailError({ statusCode: 429 }), true);
  assert.equal(isRetryableEmailError({ statusCode: 503 }), true);
  assert.equal(isRetryableEmailError({ name: 'rate_limit_exceeded' }), true);
  assert.equal(isRetryableEmailError({ code: 'ECONNRESET' }), true);
  assert.equal(isRetryableEmailError({ responseCode: 421 }), true);
});

test('permanentes: dominio no verificado (403), email inválido (422), SMTP 5xx o error desconocido NO se reintentan', () => {
  assert.equal(isRetryableEmailError({ statusCode: 403, name: 'validation_error' }), false);
  assert.equal(isRetryableEmailError({ statusCode: 422 }), false);
  assert.equal(isRetryableEmailError({ responseCode: 550 }), false);
  assert.equal(isRetryableEmailError({}), false);
});

test('reintenta un error transitorio y termina mandando', async () => {
  let calls = 0;
  const retries: number[] = [];
  const r = await withEmailRetry(async () => {
    calls++;
    if (calls < 3) throw Object.assign(new Error('rate'), { statusCode: 429 });
    return 'ok';
  }, { sleep: noSleep, onRetry: (n) => retries.push(n) });
  assert.equal(r, 'ok');
  assert.equal(calls, 3);
  assert.deepEqual(retries, [1, 2]);
});

test('con un error permanente falla al primer intento, sin reintentar', async () => {
  let calls = 0;
  await assert.rejects(
    withEmailRetry(async () => { calls++; throw Object.assign(new Error('forbidden'), { statusCode: 403 }); }, { sleep: noSleep }),
    /forbidden/,
  );
  assert.equal(calls, 1);
});

test('agotados los reintentos, relanza el último error (1 intento + 2 reintentos por defecto)', async () => {
  let calls = 0;
  await assert.rejects(
    withEmailRetry(async () => { calls++; throw Object.assign(new Error(`caída ${calls}`), { statusCode: 500 }); }, { sleep: noSleep }),
    /caída 3/,
  );
  assert.equal(calls, 3);
});
