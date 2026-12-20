import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HOTELS } from '../src/services/hotelsList.js';
import { zoneOfHotel, zoneChangeDifference, isSelectableHotel, setHotelRegistry } from '../src/services/transferZoneLogic.js';

const PALERMO = HOTELS.find(([, z]) => z === 'palermo')![0];
const CENTRO = HOTELS.find(([, z]) => z === 'centro')![0];

test('un hotel desactivado ya no se ofrece, pero conserva su zona', () => {
  setHotelRegistry([
    { label: 'Viejo – Calle 1', zone: 'palermo', active: false },
    { label: 'Nuevo – Calle 2', zone: 'centro', active: true },
  ]);
  try {
    assert.equal(zoneOfHotel('Viejo – Calle 1'), 'palermo');
    assert.equal(isSelectableHotel('Viejo – Calle 1'), false);
    assert.equal(isSelectableHotel(' nuevo –  calle 2 '), true);
    assert.equal(isSelectableHotel('Otro – Calle 3'), false);
    assert.equal(isSelectableHotel(''), false);
  } finally {
    setHotelRegistry(HOTELS.map(([label, zone]) => ({ label, zone, active: true })));
  }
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
