import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hideCode } from '../src/assistant/outputGuard.ts';

test('🔴 un bloque de código no llega al admin', () => {
  const out = hideCode('Así se calcula:\n```ts\nconst comision = total * pct;\n```\nEso es todo.');
  assert.doesNotMatch(out, /const comision|```/);
  assert.match(out, /^Así se calcula:\n_\(No muestro código\.\)_\nEso es todo\.$/);
});

test('un bloque que todavía se está escribiendo tampoco se ve', () => {
  assert.doesNotMatch(hideCode('Mirá:\n```sql\nSELECT * FROM orders'), /SELECT/);
  assert.doesNotMatch(hideCode('~~~\nsecreto'), /secreto/);
});

test('🔴 las rutas y los nombres de archivo se ocultan', () => {
  for (const ref of [
    'api/src/services/refundLogic.ts', 'apps/web/src/pages/admin', '/workspace/repo/api/src', '.claude/contexto/negocio.md',
    'negocio.md', 'refundLogic.ts', '072_assistant.sql', 'package.json', '.env', 'api/.env', 'OrderDetail.tsx',
  ]) {
    const out = hideCode(`Está en ${ref}.`);
    assert.ok(!out.includes(ref), `${ref} → ${out}`);
    assert.match(out, /\(archivo interno\)/);
  }
});

test('los nombres internos entre comillas invertidas se ocultan', () => {
  for (const ref of ['computeBookingTotals()', 'paid_to_seller_at', 'markNetSettled', 'ASSISTANT_AGENT_ID', 'SELECT * FROM sellers']) {
    assert.equal(hideCode(`Usa \`${ref}\`.`), 'Usa (detalle interno).', ref);
  }
});

test('los datos del negocio no se tocan', () => {
  for (const texto of [
    'La orden `a1b2c3d4` es de HOT-8B6E y de `ADMINPREVIEW`.',
    'Escribile a juan_perez@gmail.com o maria.sh@empresa.com.ar.',
    'Se cobra con tarjeta/PIX y/o efectivo: USD 1.625,50 el 28/11/2026.',
    'El link es https://tangoqr-dev.onrender.com/admin y el dólar sale de dolarapi.com.',
    'Entrá a Settings → Emails y tocá **Guardar**.',
    'Corre en Node.js.',
  ]) assert.equal(hideCode(texto), texto);
});

test('los enlaces a pantallas del panel y a Trello no se ocultan', () => {
  for (const texto of [
    'Andá a [Cupos del 05/12](/admin/products/bulk-capacity?fecha=2026-12-05#cupo-por-fecha).',
    '[la orden a1b2c3d4](/admin/orders/a1b2c3d4-0000-4000-8000-123456789abc) y [liquidar](/admin/sellers/12?tab=orders)',
    '[Contenido](/admin/content?tab=seller-faq) · [Settings](/admin/settings#emails) · [BUG-2](https://trello.com/c/pFDM4UUh/2-bug-2)',
  ]) assert.equal(hideCode(texto), texto);
});
