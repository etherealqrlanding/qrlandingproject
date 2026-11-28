import { test } from 'node:test';
import assert from 'node:assert/strict';
import { todayInBuenosAires, isPastSameDayCutoff, isBeyondHorizon, horizonLastDate } from '../src/services/bookingWindowLogic.ts';

// 2026-11-28 23:30 UTC = 20:30 en Buenos Aires.
const now = new Date('2026-11-28T23:30:00Z');

test('"hoy" es el día de Buenos Aires, no el de UTC', () => {
  assert.equal(todayInBuenosAires(new Date('2026-11-29T02:00:00Z')), '2026-11-28'); // 23:00 en BA
});

test('🔴 pasado el horario límite no se vende para hoy', () => {
  assert.equal(isPastSameDayCutoff('2026-11-28', '20:00', now), true);
  assert.equal(isPastSameDayCutoff('2026-11-28', '21:00', now), false);
});

test('el horario límite solo afecta a las reservas de HOY', () => {
  assert.equal(isPastSameDayCutoff('2026-11-29', '20:00', now), false);
  assert.equal(isPastSameDayCutoff('2026-11-28', null, now), false);
});

test('🔴 no se vende más allá del horizonte de meses', () => {
  assert.equal(horizonLastDate(3, now), '2027-02-28');
  assert.equal(isBeyondHorizon('2027-02-28', 3, now), false);
  assert.equal(isBeyondHorizon('2027-03-01', 3, now), true);
});

test('sin horizonte configurado no hay tope', () => {
  assert.equal(isBeyondHorizon('2030-01-01', null, now), false);
});

test('los mensajes al cliente dicen el límite real', async () => {
  const { horizonMessage, cutoffMessage } = await import('../src/services/bookingWindowLogic.ts');
  assert.equal(horizonMessage(1), 'Por ahora se puede reservar hasta 1 mes hacia adelante.');
  assert.equal(horizonMessage(3), 'Por ahora se puede reservar hasta 3 meses hacia adelante.');
  assert.match(cutoffMessage('20:00'), /hasta las 20:00/);
});
