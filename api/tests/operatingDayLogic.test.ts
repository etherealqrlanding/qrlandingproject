import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isOperatingDay, isoDayOfWeek } from '../src/services/operatingDayLogic.ts';

test('día ISO de la semana (1 = lunes … 7 = domingo), sin depender de la zona horaria', () => {
  assert.equal(isoDayOfWeek('2026-11-30'), 1); // lunes
  assert.equal(isoDayOfWeek('2026-12-06'), 7); // domingo
});

test('🔴 si la casa no opera ese día, no se vende aunque el tier sí opere', () => {
  // Casa cerrada los lunes, tier abierto todos los días.
  assert.equal(isOperatingDay('2026-11-30', [1, 2, 3, 4, 5, 6, 7], [2, 3, 4, 5, 6, 7]), false);
});

test('si el tier no opera ese día, no se vende aunque la casa sí', () => {
  assert.equal(isOperatingDay('2026-11-30', [5, 6], [1, 2, 3, 4, 5, 6, 7]), false);
});

test('abierto solo si está en los dos', () => {
  assert.equal(isOperatingDay('2026-12-04', [5, 6], [1, 2, 3, 4, 5, 6, 7]), true); // viernes
});

test('un arreglo vacío no restringe (mismo criterio que tenía el checkout)', () => {
  assert.equal(isOperatingDay('2026-11-30', [], [1]), true);
  assert.equal(isOperatingDay('2026-11-30', [1], []), true);
  assert.equal(isOperatingDay('2026-11-30', null, undefined), true);
});
