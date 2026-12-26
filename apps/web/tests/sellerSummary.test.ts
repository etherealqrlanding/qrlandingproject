import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareGain, monthName, reservas, reservationsRange, showsCash } from '../src/lib/sellerSummary';

test('superó el mes anterior: porcentaje y barra completa', () => {
  assert.deepEqual(compareGain(144700, 118000, '2026-11'), { badge: '23% más que noviembre', text: 'Ya superaste noviembre (ARS 118.000)', progress: 100 });
});
test('todavía no lo superó: texto neutro con lo que falta', () => {
  assert.deepEqual(compareGain(59000, 118000, '2026-11'), { badge: null, text: 'Te faltan ARS 59.000 para igualar noviembre', progress: 50 });
});
test('sin ganancia el mes anterior no hay comparación', () => {
  assert.equal(compareGain(1000, 0, '2026-11'), null);
});
test('igual o apenas por encima: nunca dice "0% más"', () => {
  assert.equal(compareGain(1000, 1000, '2026-12')?.text, 'Igualaste diciembre (ARS 1.000)');
  assert.equal(compareGain(1001, 1000, '2026-12')?.badge, null);
});
test('cuenta solo digital: no ve efectivo, salvo que todavía deba algo', () => {
  assert.deepEqual([showsCash(true, 0), showsCash(false, 0), showsCash(false, 500)], [true, false, true]);
});
test('textos', () => {
  assert.equal(monthName('2027-01'), 'enero');
  assert.equal(reservationsRange(3, '2026-12-01', '2026-12-14'), '3 reservas del 01/12 al 14/12');
  assert.equal(reservationsRange(1, '2026-12-14', '2026-12-14'), '1 reserva del 14/12');
  assert.deepEqual([reservas(1), reservas(4)], ['1 reserva', '4 reservas']);
});
