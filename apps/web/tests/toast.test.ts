import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toast, registerToastHost, toastDuration, type ToastItem } from '../src/lib/toast.ts';

test('un cartel pedido antes de montar el host se entrega al montarlo', () => {
  toast('Orden archivada');
  const vistos: ToastItem[] = [];
  const off = registerToastHost((t) => vistos.push(t));
  toast('Guardado', 'info');
  off();
  assert.deepEqual(vistos.map((t) => [t.message, t.tone]), [['Orden archivada', 'success'], ['Guardado', 'info']]);
});

test('los textos largos quedan más tiempo, con tope', () => {
  assert.equal(toastDuration('Listo'), 3500);
  assert.ok(toastDuration('Listo', 'x'.repeat(90)) > 3500);
  assert.equal(toastDuration('x'.repeat(1000)), 10_000);
});

test('con un botón para seguir queda al menos 7 segundos', () => {
  assert.equal(toastDuration('Orden archivada', '', true), 7000);
});

test('el detalle y el botón llegan al cartel', () => {
  const vistos: ToastItem[] = [];
  const off = registerToastHost((t) => vistos.push(t));
  toast('Orden archivada', { detail: 'Queda en el Archivo.', action: { label: 'Ver archivo', to: '/admin/orders/archivo' } });
  off();
  assert.equal(vistos[0].detail, 'Queda en el Archivo.');
  assert.deepEqual(vistos[0].action, { label: 'Ver archivo', to: '/admin/orders/archivo' });
  assert.equal(vistos[0].tone, 'success');
});
