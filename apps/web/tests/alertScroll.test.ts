import { test } from 'node:test';
import assert from 'node:assert/strict';
import { avisoVisible, primerAviso } from '../src/lib/alertScroll.ts';

test('un aviso que se ve entero no mueve la pantalla', () => {
  assert.equal(avisoVisible({ top: 200, bottom: 260 }, 800), true);
});

test('un aviso arriba de la pantalla (fuera de vista) o cortado abajo hay que mostrarlo', () => {
  assert.equal(avisoVisible({ top: -300, bottom: -240 }, 800), false);
  assert.equal(avisoVisible({ top: 780, bottom: 840 }, 800), false);
});

test('con varios avisos nuevos se va al primero de arriba', () => {
  const a = primerAviso([{ id: 'b', box: { top: 900, bottom: 950 } }, { id: 'a', box: { top: -100, bottom: -50 } }]);
  assert.equal(a?.id, 'a');
  assert.equal(primerAviso([]), null);
});
