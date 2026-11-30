import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assistantLink } from '../src/lib/panelLinks.ts';
import { PANEL_ROUTES } from '../../../api/src/assistant/panelRoutes.ts';

const src = (f: string) => readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8');
const uuid = 'a1b2c3d4-0000-4000-8000-123456789abc';
const ejemplo = (ruta: string) => ruta
  .replace('{estado}', 'paid').replace('{codigo}', 'HOT-8B6E').replaceAll('{YYYY-MM-DD}', '2026-12-05')
  .replace('{id_completo}', uuid).replace('{id}', '12');

test('🔴 toda ruta que conoce el asistente es un enlace que la web acepta', () => {
  for (const r of PANEL_ROUTES) {
    const href = ejemplo(r.ruta);
    assert.deepEqual(assistantLink(href), { tipo: 'panel', to: href }, `${r.nombre}: ${href}`);
  }
});

test('🔴 toda ruta del catálogo existe en la aplicación', () => {
  const app = src('App.tsx');
  const declaradas = [...app.matchAll(/<Route path="([^"]+)"/g)].map((m) => m[1]);
  for (const r of PANEL_ROUTES) {
    const ruta = r.ruta.split(/[?#]/)[0].replace(/^\/admin\/?/, '').replace('{id_completo}', ':publicId').replace('{id}', ':id');
    assert.ok(ruta === '' || declaradas.includes(ruta), `${r.nombre}: falta la ruta "${ruta}"`);
  }
});

test('🔴 las secciones y pestañas del catálogo están de verdad en sus pantallas', () => {
  const paginas: Record<string, string> = {
    '/admin/settings': 'pages/admin/SettingsPage.tsx', '/admin/products/bulk-capacity': 'pages/admin/BulkCapacityPage.tsx',
    '/admin/products/{id}': 'pages/admin/ProductForm.tsx', '/admin/sellers/{id}': 'pages/admin/SellerForm.tsx',
    '/admin/content': 'pages/admin/ContentPage.tsx', '/admin/orders': 'pages/admin/OrdersList.tsx',
  };
  for (const r of PANEL_ROUTES.filter((x) => /[?#]/.test(x.ruta))) {
    const [base] = r.ruta.split(/[?#]/);
    const codigo = src(paginas[base]);
    const seccion = /#([a-z-]+)$/.exec(r.ruta)?.[1];
    if (seccion) assert.ok(codigo.includes(`id="${seccion}"`), `${base} no tiene la sección ${seccion}`);
    const tab = /[?&]tab=([a-z-]+)/.exec(r.ruta)?.[1];
    if (tab) {
      assert.ok(codigo.includes(`'${tab}'`), `${base} no tiene la pestaña ${tab}`);
      assert.match(codigo, /useTabFromUrl<\w+>\(/, `${base} no abre la pestaña desde la dirección`);
    }
    for (const p of [...r.ruta.matchAll(/[?&](estado|recomendador|desde|hasta|fecha)=/g)].map((m) => m[1])) {
      assert.ok(codigo.includes(`get('${p}')`), `${base} no lee el parámetro ${p}`);
    }
  }
});

test('🔴 nada fuera de la lista blanca se puede cliquear', () => {
  for (const href of [
    'https://malo.example/admin', 'http://trello.com/c/abc', 'https://trello.com.malo.example/c/abc', '//malo.example',
    'javascript:alert(1)', 'data:text/html,x', '/admin/../seller', '/admin/orders/a1b2c3d4', '/admin/loquesea', '/seller/ventas',
    '/admin/orders?estado=todas', '/admin/orders?borrar=1', '/admin/settings#otra', '/admin/sellers/12?tab=pagar', '/admin/holds?x=1',
    '/api/admin/orders', '/admin/orders?constructor=1', '/admin/sellers/abc',
  ]) assert.equal(assistantLink(href), null, href);
});

test('las tarjetas de Trello se abren aparte', () => {
  assert.equal(assistantLink('https://trello.com/c/pFDM4UUh/2-bug-2')?.tipo, 'trello');
});
