import test from 'node:test';
import assert from 'node:assert/strict';
import { initialOpenCards, openCard, toggleCard } from '../src/lib/openCards';

test('se pueden tener dos servicios abiertos; al abrir el tercero se cierra el más viejo', () => {
  let open: number[] = [];
  for (const id of [1, 2]) open = toggleCard(open, id);
  assert.deepEqual(open, [1, 2]);
  open = toggleCard(open, 3);
  assert.deepEqual(open, [2, 3]);
  assert.deepEqual(toggleCard(open, 1), [3, 1]);
});

test('tocar una abierta la cierra; abrir la que ya está abierta no cierra ninguna', () => {
  assert.deepEqual(toggleCard([1, 2], 1), [2]);
  assert.deepEqual(openCard([1, 2], 1), [1, 2]);
});

test('arranca abierto el servicio elegido en la home; sin elección, todas cerradas', () => {
  assert.deepEqual(initialOpenCards([1, 2, 3], 2), [2]);
  assert.deepEqual(initialOpenCards([1, 2, 3], null), []);
  assert.deepEqual(initialOpenCards([1, 2, 3], 99), []);
});

test('una casa con un solo servicio lo muestra abierto', () => {
  assert.deepEqual(initialOpenCards([7]), [7]);
});
