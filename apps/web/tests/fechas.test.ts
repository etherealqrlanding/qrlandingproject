import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hoyBuenosAires, sumarDias, sumarMeses } from '../src/lib/fechas.ts';

test('a las 22:30 de Buenos Aires sigue siendo el mismo día', () => {
  assert.equal(hoyBuenosAires(new Date('2026-12-10T22:30:00-03:00')), '2026-12-10');
  assert.equal(hoyBuenosAires(new Date('2026-12-11T00:10:00-03:00')), '2026-12-11');
});

test('suma días y meses cruzando de mes y de año', () => {
  assert.equal(sumarDias('2026-12-25', 14), '2027-01-08');
  assert.equal(sumarMeses('2026-11-30', 3), '2027-03-02');
});
