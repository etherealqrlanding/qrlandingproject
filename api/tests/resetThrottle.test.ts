import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createResetThrottle } from '../src/services/resetThrottleLogic.js';

test('un segundo pedido para la misma casilla dentro de la ventana no envía', () => {
  const t = createResetThrottle(60_000);
  assert.equal(t.allow('Ana@Mail.com', 1_000), true);
  assert.equal(t.allow('ana@mail.com ', 30_000), false, 'mayúsculas y espacios no esquivan el freno');
  assert.equal(t.allow('ana@mail.com', 61_001), true, 'pasada la ventana vuelve a enviar');
});

test('casillas distintas no se bloquean entre sí', () => {
  const t = createResetThrottle(60_000);
  assert.equal(t.allow('a@x.com', 0), true);
  assert.equal(t.allow('b@x.com', 1), true);
});

test('el mapa no crece sin límite', () => {
  const t = createResetThrottle(60_000, 3);
  for (let i = 0; i < 10; i++) assert.equal(t.allow(`u${i}@x.com`, i), true);
});
