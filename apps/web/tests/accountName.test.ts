import { test } from 'node:test';
import assert from 'node:assert/strict';
import { splitAccountName } from '../src/lib/accountName.ts';

test('separa el lugar del detalle en "Hotel Carsson - Conserjería"', () => {
  assert.deepEqual(splitAccountName('Hotel Carsson - Conserjería'), { main: 'Hotel Carsson', detail: 'Conserjería' });
  assert.deepEqual(splitAccountName('Hotel Carsson – Recepción'), { main: 'Hotel Carsson', detail: 'Recepción' });
});

test('sin guion con espacios, el nombre queda entero (no corta "Buenos-Aires" ni nombres simples)', () => {
  assert.deepEqual(splitAccountName('Guía Juan'), { main: 'Guía Juan', detail: null });
  assert.deepEqual(splitAccountName('Casa-Tango Club'), { main: 'Casa-Tango Club', detail: null });
  assert.deepEqual(splitAccountName('  '), { main: '', detail: null });
});

test('si hay más de un guion, el detalle conserva el resto', () => {
  assert.deepEqual(splitAccountName('Hotel X - Conserjería - Turno noche'), { main: 'Hotel X', detail: 'Conserjería - Turno noche' });
});
