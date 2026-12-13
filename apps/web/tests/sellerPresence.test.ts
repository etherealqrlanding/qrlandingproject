import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sellerPresence } from '../src/lib/sellerPresence.ts';

// 12/12/2026 15:00 en Buenos Aires = 18:00 UTC.
const now = new Date('2026-12-12T18:00:00Z');

test('con el portal abierto dice En línea aunque la última conexión sea vieja', () => {
  assert.equal(sellerPresence(true, '2026-01-01T00:00:00Z', now).label, 'En línea');
});

test('sin dato: sin conexiones', () => {
  assert.equal(sellerPresence(false, null, now).label, 'Sin conexiones');
});

test('reciente en minutos, hoy y ayer en hora de Buenos Aires', () => {
  assert.equal(sellerPresence(false, '2026-12-12T17:55:00Z', now).label, 'Hace 5 min');
  assert.equal(sellerPresence(false, '2026-12-12T13:32:00Z', now).label, 'Hoy 10:32');
  assert.equal(sellerPresence(false, '2026-12-12T02:10:00Z', now).label, 'Ayer 23:10'); // UTC ya es 12, en BA todavía 11
});

test('días y fecha completa', () => {
  assert.equal(sellerPresence(false, '2026-12-09T18:00:00Z', now).label, 'Hace 3 días');
  assert.equal(sellerPresence(false, '2026-11-20T18:00:00Z', now).label, '20/11/2026');
  assert.equal(sellerPresence(false, '2026-11-20T18:00:00Z', now).title, 'Última conexión: 20/11/2026 15:00');
});
