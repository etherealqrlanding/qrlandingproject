import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createBackStack } from '../src/lib/backStack.ts';

// Historial imitado: una pila de entradas (true = nuestra). Lo diferido se corre con flush().
function historial() {
  const h = { entradas: [false], pos: 0, cola: [] as Array<() => void> };
  const stack = createBackStack({
    push: () => { h.entradas.length = h.pos + 1; h.entradas.push(true); h.pos++; },
    go: (d) => { h.pos += d; h.cola.push(() => stack.onPop()); },
    isOurs: () => h.entradas[h.pos],
    defer: (fn) => { h.cola.push(fn); },
  });
  const flush = () => { while (h.cola.length) h.cola.shift()!(); };
  const atras = () => { h.pos--; stack.onPop(); flush(); };
  const navegar = () => { h.entradas.length = h.pos + 1; h.entradas.push(false); h.pos++; };
  return { h, stack, flush, atras, navegar };
}

test('"atrás" cierra la ventana y no sale de la página', () => {
  const { h, stack, flush, atras } = historial();
  let cerrada = 0;
  stack.register(() => { cerrada++; });
  flush();
  atras();
  assert.equal(cerrada, 1);
  assert.equal(h.pos, 0);
});

test('cerrarla con su botón deja el historial como estaba', () => {
  const { h, stack, flush } = historial();
  let cerrada = 0;
  const quitar = stack.register(() => { cerrada++; });
  flush();
  quitar();
  flush();
  assert.equal(h.pos, 0);
  assert.equal(cerrada, 0);
});

test('cambiar de paso (se desmonta una y se monta otra) no mueve el historial', () => {
  const { h, stack, flush } = historial();
  const quitar = stack.register(() => {});
  flush();
  quitar();
  stack.register(() => {});
  flush();
  assert.equal(h.pos, 1);
});

test('si se navegó a otra página desde la ventana, no se vuelve atrás', () => {
  const { h, stack, flush, navegar } = historial();
  const quitar = stack.register(() => {});
  flush();
  navegar();
  quitar();
  flush();
  assert.equal(h.pos, 2);
});

test('con dos ventanas, atrás cierra de a una; una ocupada no se cierra', () => {
  const { h, stack, flush, atras } = historial();
  const cerradas: string[] = [];
  stack.register(() => { cerradas.push('abajo'); });
  const quitar = stack.register(() => { cerradas.push('arriba'); quitar(); });
  flush();
  atras();
  assert.deepEqual(cerradas, ['arriba']);
  atras();
  assert.deepEqual(cerradas, ['arriba', 'abajo']);
  assert.equal(h.pos, 0);

  const ocupada = historial();
  ocupada.stack.register(() => false);
  ocupada.flush();
  ocupada.atras();
  assert.equal(ocupada.h.pos, 1);
});
