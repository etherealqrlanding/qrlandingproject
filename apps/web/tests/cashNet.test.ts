import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cashNetArs, cashNetUsd } from '../src/lib/cashNet.ts';
import { cashNetArs as servidor } from '../../../api/src/services/settlementLogic.ts';

test('la web muestra el mismo neto que el servidor, con y sin neto cargado', () => {
  for (const net of [60, 66.67, null]) {
    const web = cashNetArs({ net_total_usd: net, exchange_rate_used: '1050', total_ars: 105000, commission_amount_ars: 40000 });
    assert.equal(web, servidor({ netTotalUsd: net, exchangeRate: 1050, totalArs: 105000, commissionArs: 40000 }));
  }
  assert.equal(cashNetUsd({ net_total_usd: null, total_usd: 100, commission_amount_usd: 0 }), 100);
});
