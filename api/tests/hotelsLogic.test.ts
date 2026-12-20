import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hotelInputSchema, hotelLabel, tariffZone } from '../src/services/hotelsLogic.js';

test('un hotel válido se limpia de espacios', () => {
  const r = hotelInputSchema.parse({ name: '  Hotel   Sol ', address: ' Calle  1 ', zone: 'Palermo' });
  assert.deepEqual(r, { name: 'Hotel Sol', address: 'Calle 1', zone: 'Palermo' });
  assert.equal(hotelLabel(r), 'Hotel Sol – Calle 1');
});

test('faltan datos o la zona no existe: se rechaza con un mensaje en español', () => {
  const msg = (x: unknown) => { const r = hotelInputSchema.safeParse(x); return r.success ? null : r.error.issues[0].message; };
  assert.equal(msg({ name: '  ', address: 'Calle 1', zone: 'Palermo' }), 'Falta el nombre.');
  assert.equal(msg({ name: 'A', address: '', zone: 'Palermo' }), 'Falta la dirección.');
  assert.equal(msg({ name: 'A', address: 'B', zone: 'Mendoza' }), 'Elegí una zona de la lista.');
});

test('la tarifa distingue solo Palermo', () => {
  assert.equal(tariffZone('Palermo'), 'palermo');
  for (const z of ['San Telmo', 'Puerto Madero', 'Retiro', 'Recoleta', 'Centro']) assert.equal(tariffZone(z), 'centro');
});
