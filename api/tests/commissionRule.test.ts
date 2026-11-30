import { test } from 'node:test';
import assert from 'node:assert/strict';
import { effectiveCommissionPercent } from '../src/services/commissionRule.ts';

test('base del perfil + ajuste del tier', () => {
  assert.equal(effectiveCommissionPercent(12, 3, null), 15);
});

test('🔴 el override REEMPLAZA al ajuste del tier, no se suma', () => {
  assert.equal(effectiveCommissionPercent(12, 3, 5), 17);
});

test('🔴 un override de 0 también reemplaza (anula el ajuste del tier)', () => {
  assert.equal(effectiveCommissionPercent(12, 3, 0), 12);
});

test('ajustes negativos bajan la comisión', () => {
  assert.equal(effectiveCommissionPercent(10, -4, null), 6);
});

test('perfil sin base configurada usa 10 %', () => {
  assert.equal(effectiveCommissionPercent(undefined, 2, null), 12);
});

test('sin ajuste ni override queda la base', () => {
  assert.equal(effectiveCommissionPercent(8, null, undefined), 8);
});

test('se acota a 0–100 y a dos decimales', () => {
  assert.equal(effectiveCommissionPercent(10, -50, null), 0);
  assert.equal(effectiveCommissionPercent(90, 40, null), 100);
  assert.equal(effectiveCommissionPercent(10.005, 0.001, null), 10.01);
});
