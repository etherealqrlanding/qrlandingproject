import { test } from 'node:test';
import assert from 'node:assert/strict';
import { operatorMayDo } from '../src/services/adminRoleLogic.js';

const orden = '/orders/3a36aac4-a8ed-4ad1-96b2-b129c8c5bff8';

test('el Operador consulta y cambia estados de órdenes', () => {
  assert.equal(operatorMayDo('GET', '/settings'), true);
  assert.equal(operatorMayDo('PATCH', `${orden}/status`), true);
  assert.equal(operatorMayDo('POST', `${orden}/collect-cash`), true);
  assert.equal(operatorMayDo('POST', '/orders/bulk-archive'), true);
});

test('no toca plata, precios, configuración ni recomendadores', () => {
  for (const [m, p] of [
    ['POST', `${orden}/refund`], ['POST', `${orden}/modify`], ['POST', `${orden}/add-mp`], ['POST', '/orders'],
    ['PUT', '/settings/exchange-rate-markup'], ['PUT', '/settings/maintenance'], ['PATCH', '/products/options/3'],
    ['DELETE', '/sellers/4/permanent'], ['POST', '/sellers/4/commissions/mark-paid'], ['POST', '/uploads/sign'],
    ['POST', `${orden}/status/../refund`],
  ]) assert.equal(operatorMayDo(m, p), false, `${m} ${p}`);
});
