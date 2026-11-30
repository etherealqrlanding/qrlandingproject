import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildDataQuery, DataQueryError, LIMITE_MAXIMO } from '../src/assistant/dataQuery.ts';
import { DATASETS, datasetsHelp } from '../src/assistant/datasets.ts';

const ordenes = DATASETS.ordenes;

test('🔴 ningún conjunto expone PINs, tokens, documentos, datos de pago crudos ni identificadores de login', () => {
  const prohibido = /pin_hash|token|supabase_user_id|customer_dni|->>'dni'|init_point|preference_id|qrcode|\be\.payload\b|nautt_order_uuid|password|admin_pin_resets|pin_resets|order_action_tokens|\.\*/i;
  for (const [nombre, d] of Object.entries(DATASETS)) {
    for (const [col, [expr]] of Object.entries(d.columnas)) {
      assert.doesNotMatch(`${col} ${expr}`, prohibido, `${nombre}.${col}`);
    }
    assert.doesNotMatch(d.from.replace('SELECT * FROM order_items', ''), prohibido, nombre);
  }
});

test('cada conjunto declara columnas por defecto y orden que existen', () => {
  for (const [nombre, d] of Object.entries(DATASETS)) {
    for (const c of d.porDefecto) assert.ok(Object.hasOwn(d.columnas, c), `${nombre}: ${c}`);
    assert.ok(Object.hasOwn(d.columnas, d.orden.columna), `${nombre}: orden`);
    assert.doesNotThrow(() => buildDataQuery(d, {}));
  }
});

test('los usuarios del panel quedan marcados solo para super_admin', () => {
  assert.equal(DATASETS.usuarios_admin.soloSuperAdmin, true);
});

test('🔴 los valores van como parámetros, nunca dentro del SQL', () => {
  const ataque = "x'; DROP TABLE orders;--";
  const { sql, params } = buildDataQuery(ordenes, { filtros: [{ columna: 'cliente', operador: 'contiene', valor: ataque }] });
  assert.doesNotMatch(sql, /DROP TABLE/i);
  assert.deepEqual(params, [`%${ataque.toLowerCase()}%`]);
});

test('🔴 columnas inventadas o con SQL se rechazan en columnas, filtros, grupos, sumas y orden', () => {
  const mala = 'o.customer_dni FROM orders o --';
  for (const req of [
    { columnas: [mala] }, { filtros: [{ columna: mala, operador: 'vacio' as const }] }, { agrupar_por: [mala] },
    { sumar: [mala] }, { orden: { columna: mala } }, { columnas: ['constructor'] }, { agrupar_por: ['estado'], orden: { columna: mala } },
  ]) assert.throws(() => buildDataQuery(ordenes, req), DataQueryError);
});

test('un nombre de columna equivocado devuelve la lista de las que sí existen', () => {
  assert.throws(() => buildDataQuery(DATASETS.recomendadores, { columnas: ['apellido'] }), /Columnas disponibles: codigo, nombre/);
});

test('el % y el _ que escribe el usuario se buscan literales', () => {
  const { params } = buildDataQuery(ordenes, { filtros: [{ columna: 'cliente', operador: 'contiene', valor: '50%_a' }] });
  assert.deepEqual(params, ['%50\\%\\_a%']);
});

test('cada tipo de columna valida su valor', () => {
  const f = (columna: string, operador: 'igual' | 'contiene' | 'mayor_o_igual', valor: string) =>
    () => buildDataQuery(ordenes, { filtros: [{ columna, operador, valor }] });
  assert.throws(f('total_usd', 'igual', 'mucho'), /número/);
  assert.throws(f('creada', 'mayor_o_igual', 'ayer'), /YYYY-MM-DD/);
  assert.throws(f('total_usd', 'contiene', '1'), /texto/);
  assert.throws(f('cliente', 'mayor_o_igual', 'a'), /texto/);
  assert.throws(() => buildDataQuery(ordenes, { filtros: [{ columna: 'cliente', operador: 'igual' }] }), /necesita un valor/);
  assert.match(buildDataQuery(ordenes, { filtros: [{ columna: 'creada', operador: 'mayor_o_igual', valor: '2026-11-01' }] }).sql, /Buenos_Aires/);
  assert.deepEqual(buildDataQuery(DATASETS.recomendadores, { filtros: [{ columna: 'activo', operador: 'igual', valor: 'si' }] }).params, [true]);
});

test('un resumen agrupa, cuenta y suma solo columnas numéricas', () => {
  const { sql } = buildDataQuery(ordenes, { agrupar_por: ['recomendador'], sumar: ['total_usd'], orden: { columna: 'suma_total_usd', descendente: true } });
  assert.match(sql, /COUNT\(\*\)::int AS "cantidad"/);
  assert.match(sql, /AS "suma_total_usd"/);
  assert.match(sql, /GROUP BY 1 ORDER BY "suma_total_usd" DESC/);
  assert.throws(() => buildDataQuery(ordenes, { sumar: ['cliente'] }), /numéricas/);
});

test('el límite tiene tope y no admite negativos', () => {
  assert.equal(buildDataQuery(ordenes, { limite: 100000 }).limite, LIMITE_MAXIMO);
  assert.equal(buildDataQuery(ordenes, { limite: -5 }).limite, 1);
  assert.match(buildDataQuery(ordenes, { desde: -3 }).sql, /OFFSET 0$/);
});

test('la ayuda para el modelo nombra todos los conjuntos y marca las columnas numéricas', () => {
  const help = datasetsHelp();
  for (const nombre of Object.keys(DATASETS)) assert.ok(help.includes(`• ${nombre}:`));
  assert.match(help, /total_usd#/);
});
