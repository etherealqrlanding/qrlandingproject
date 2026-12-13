import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shouldTouchLastSeen, LAST_SEEN_THROTTLE_MS } from '../src/services/sellerPresenceLogic.js';

test('la primera vez siempre guarda la última conexión', () => {
  assert.equal(shouldTouchLastSeen(undefined, 1_000), true);
});

test('dentro del minuto no vuelve a escribir; pasado el minuto, sí', () => {
  const t0 = 1_000_000;
  assert.equal(shouldTouchLastSeen(t0, t0 + LAST_SEEN_THROTTLE_MS - 1), false);
  assert.equal(shouldTouchLastSeen(t0, t0 + LAST_SEEN_THROTTLE_MS), true);
});

test('abrir o cerrar el portal la guarda aunque haya pasado menos de un minuto', () => {
  const t0 = 1_000_000;
  assert.equal(shouldTouchLastSeen(t0, t0 + 5, true), true);
});
