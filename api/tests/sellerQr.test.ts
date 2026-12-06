import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { sellerQrUrl } from '../src/services/sellerQrLogic.js';

test('el QR apunta al código permanente, nunca al alias editable', () => {
  assert.equal(sellerQrUrl('https://tangoqr.net', 'HOT-8B6E'), 'https://tangoqr.net/?ref=HOT-8B6E');
  assert.equal(sellerQrUrl('https://tangoqr.net/', 'AGE-LSAU'), 'https://tangoqr.net/?ref=AGE-LSAU', 'sin barra doble');
  // El QR siempre lleva `?ref=<código>`: ninguna forma de alias (palabra.palabra) en la ruta.
  assert.match(sellerQrUrl('https://tangoqr.net', 'HOT-8B6E'), /^https:\/\/tangoqr\.net\/\?ref=[A-Za-z0-9_-]+$/);
});

test('las rutas que generan el QR usan esa regla (y no el alias)', () => {
  for (const ruta of ['../src/routes/admin/sellers.ts', '../src/routes/seller/index.ts']) {
    const src = readFileSync(new URL(ruta, import.meta.url), 'utf8');
    assert.match(src, /sellerQrUrl\(config\.WEB_ORIGIN, seller\.code\)/, ruta);
    assert.doesNotMatch(src, /WEB_ORIGIN[^\n]*\/\$\{seller\.alias\}/, `${ruta}: el QR no puede llevar el alias`);
  }
});

test('la API no deja cambiar el código ni borrar con ventas a la fuerza', () => {
  const src = readFileSync(new URL('../src/routes/admin/sellers.ts', import.meta.url), 'utf8');
  assert.match(src, /El código del recomendador no se puede cambiar/);
  assert.match(src, /No se puede borrar un recomendador junto con sus ventas/);
  assert.doesNotMatch(src, /deleteSeller\(id, \{ force \}\)/, 'el borrado ya no acepta force');
});
