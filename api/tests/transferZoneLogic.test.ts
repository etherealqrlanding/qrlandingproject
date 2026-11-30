import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { HOTELS } from '../src/services/hotelsList.js';
import { zoneOfHotel, zoneChangeDifference } from '../src/services/transferZoneLogic.js';

const PALERMO = HOTELS.find(([, z]) => z === 'palermo')![0];
const CENTRO = HOTELS.find(([, z]) => z === 'centro')![0];

test('la lista de hoteles del servidor coincide con la de la web', () => {
  const web = readFileSync(new URL('../../apps/web/src/lib/hotels.ts', import.meta.url), 'utf8');
  const nombres = [...web.matchAll(/name:\s*(['"])((?:\\.|(?!\1).)*)\1/g)].map((m) => m[2].replace(/\\(.)/g, '$1'));
  assert.equal(HOTELS.length, nombres.length, 'cantidad de hoteles distinta');
  for (const n of nombres) assert.ok(HOTELS.some(([l]) => l.startsWith(`${n} – `)), `falta en el servidor: ${n}`);
});

test('la zona sale del hotel', () => {
  assert.equal(zoneOfHotel(PALERMO), 'palermo');
  assert.equal(zoneOfHotel(`  ${PALERMO.toUpperCase()} `), 'palermo');
  assert.equal(zoneOfHotel(CENTRO), 'centro');
  assert.equal(zoneOfHotel('Un hotel que no está'), null);
});

test('cambiar de zona calcula la diferencia por todos los pasajeros con traslado', () => {
  const base = { transferMode: 'optional' as const, basePriceUsd: 10, palermoPriceUsd: 15, paxWithTransfer: 4 };
  assert.equal(zoneChangeDifference({ ...base, oldHotel: CENTRO, newHotel: PALERMO }), 20);
  assert.equal(zoneChangeDifference({ ...base, oldHotel: PALERMO, newHotel: CENTRO }), -20);
  assert.equal(zoneChangeDifference({ ...base, oldHotel: CENTRO, newHotel: CENTRO }), 0);
  assert.equal(zoneChangeDifference({ ...base, transferMode: 'included', oldHotel: CENTRO, newHotel: PALERMO }), 0);
});
