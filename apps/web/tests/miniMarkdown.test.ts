import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseMarkdown, parseInline } from '../src/lib/miniMarkdown.ts';

test('negrita, cursiva y código en línea', () => {
  assert.deepEqual(parseInline('**Hoy** hay *pocos* lugares en `2026-12-05`'), [
    { t: 'bold', v: [{ t: 'text', v: 'Hoy' }] },
    { t: 'text', v: ' hay ' },
    { t: 'italic', v: [{ t: 'text', v: 'pocos' }] },
    { t: 'text', v: ' lugares en ' },
    { t: 'code', v: '2026-12-05' },
  ]);
});

test('un asterisco suelto o una multiplicación no se toman como cursiva', () => {
  assert.deepEqual(parseInline('100 * 1.050 = 105.000'), [{ t: 'text', v: '100 * 1.050 = 105.000' }]);
  assert.deepEqual(parseInline('**sin cerrar'), [{ t: 'text', v: '**sin cerrar' }]);
});

test('títulos, párrafos y listas', () => {
  const b = parseMarkdown('# Resumen\nLínea uno\nsigue\n\n- uno\n- **dos**\n\n1. primero\n2. segundo');
  assert.equal(b[0].t, 'heading');
  assert.deepEqual(b[1], { t: 'p', v: [{ t: 'text', v: 'Línea uno sigue' }] });
  assert.equal(b[2].t, 'ul');
  assert.equal(b[2].t === 'ul' && b[2].items.length, 2);
  assert.equal(b[3].t === 'ol' && b[3].items.length, 2);
});

test('tablas con encabezado', () => {
  const b = parseMarkdown('| Concepto | Monto |\n|---|---:|\n| Venta | USD 100 |\n| Comisión | **10.000 ARS** |\n\nfin');
  assert.equal(b[0].t, 'table');
  if (b[0].t !== 'table') return;
  assert.equal(b[0].head.length, 2);
  assert.equal(b[0].rows.length, 2);
  assert.deepEqual(b[0].rows[1][1], [{ t: 'bold', v: [{ t: 'text', v: '10.000 ARS' }] }]);
  assert.equal(b[1].t, 'p');
});

test('🔴 el HTML que venga en el texto queda como texto, nunca como etiqueta', () => {
  assert.deepEqual(parseMarkdown('<img src=x onerror=alert(1)>'), [
    { t: 'p', v: [{ t: 'text', v: '<img src=x onerror=alert(1)>' }] },
  ]);
});

test('un enlace guarda su texto y su destino, también dentro de negrita y tablas', () => {
  assert.deepEqual(parseInline('Andá a [Órdenes](/admin/orders?estado=paid).'), [
    { t: 'text', v: 'Andá a ' },
    { t: 'link', v: [{ t: 'text', v: 'Órdenes' }], href: '/admin/orders?estado=paid' },
    { t: 'text', v: '.' },
  ]);
  assert.equal(parseInline('**[Cupos](/admin/holds)**')[0].t, 'bold');
  // Corchetes sueltos o un enlace a medio escribir quedan como texto.
  assert.deepEqual(parseInline('[BUG] sin destino'), [{ t: 'text', v: '[BUG] sin destino' }]);
  assert.deepEqual(parseInline('[a](/admin/ord'), [{ t: 'text', v: '[a](/admin/ord' }]);
});
