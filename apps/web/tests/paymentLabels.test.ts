import { test } from 'node:test';
import assert from 'node:assert/strict';
import { paymentLabel, settlementConfirmText } from '../src/lib/paymentLabels.ts';

test('cada medio de pago tiene nombre legible; uno desconocido se muestra tal cual', () => {
  assert.equal(paymentLabel('mercadopago'), 'Tarjeta');
  assert.equal(paymentLabel('pix'), 'PIX');
  assert.equal(paymentLabel('cash'), 'Efectivo');
  assert.equal(paymentLabel('otro'), 'otro');
});

test('liquidar: las ventas online se anuncian como tarjeta o PIX, no solo tarjeta', () => {
  const text = settlementConfirmText({ onlineCount: 2, onlineArs: 1000.4, cashCount: 1, cashArs: 2000 });
  assert.match(text, /^Liquidar 3 venta\(s\) por un total de ARS 3\.000\?/);
  assert.match(text, /2 online, con tarjeta o PIX \(ARS 1\.000\)/);
  assert.match(text, /1 en efectivo \(ARS 2\.000\)/);
});

test('liquidar: no se listan los medios sin ventas tildadas', () => {
  const soloEfectivo = settlementConfirmText({ onlineCount: 0, onlineArs: 0, cashCount: 1, cashArs: 500 });
  assert.doesNotMatch(soloEfectivo, /online/);
  const soloOnline = settlementConfirmText({ onlineCount: 1, onlineArs: 500, cashCount: 0, cashArs: 0 });
  assert.doesNotMatch(soloOnline, /efectivo/);
});
