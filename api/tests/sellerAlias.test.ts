import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ALIAS_WORDS, ALIAS_REGEX, FILE_EXTENSIONS, generateAlias, isValidAlias, normalizeAlias } from '../src/services/sellerAliasLogic.js';

test('la lista de palabras es válida, sin repetidas y sin nombres de archivo', () => {
  assert.equal(new Set(ALIAS_WORDS).size, ALIAS_WORDS.length, 'sin palabras repetidas');
  for (const w of ALIAS_WORDS) assert.match(w, /^[a-z]{3,10}$/, w);
  // Un alias como "foco.css" o "logo.png" lo serviría el hosting como archivo en vez de la página.
  for (const e of FILE_EXTENSIONS) assert.ok(!ALIAS_WORDS.includes(e), e);
  assert.ok(ALIAS_WORDS.length * (ALIAS_WORDS.length - 1) > 10_000, 'combinaciones de sobra');
});

test('la lista de la migración 077 es la misma que la del código', () => {
  const sql = readFileSync(new URL('../migrations/077_seller_alias.sql', import.meta.url), 'utf8');
  const bloque = /words TEXT\[\] := ARRAY\[([\s\S]*?)\];/.exec(sql)![1];
  const palabras = [...bloque.matchAll(/'([a-z]+)'/g)].map((m) => m[1]);
  assert.deepEqual(palabras, [...ALIAS_WORDS]);
});

test('normalizar lleva lo escrito o dictado a la forma canónica', () => {
  assert.equal(normalizeAlias('Foco.Toro'), 'foco.toro');
  assert.equal(normalizeAlias('  poder.rocío '), 'poder.rocio');
  assert.equal(normalizeAlias('foco toro'), 'foco.toro');
  assert.equal(normalizeAlias('foco-toro'), 'focotoro', 'el guion no separa: así HOT-123 nunca parece un alias');
  assert.equal(normalizeAlias('AGE-LSAU'), 'agelsau');
  assert.equal(normalizeAlias('/foco.toro/'), 'foco.toro');
  assert.equal(normalizeAlias('foco..toro'), 'foco.toro');
  assert.equal(normalizeAlias('FOCÓ TORÓ'), 'foco.toro');
});

test('un alias es válido solo si son dos palabras de letras con un punto', () => {
  for (const ok of ['foco.toro', 'poder.rocio', 'sol.mar']) assert.ok(isValidAlias(ok), ok);
  for (const mal of ['foco', 'foco.toro.luna', 'Foco.toro', 'foco.toró', 'fo.toro', 'foco.t0ro', 'hot-123', '', 'foco.toro ', 'admin', 'foco.css', 'logo.png', 'favicon.ico', 'age.json']) assert.ok(!isValidAlias(mal), mal);
  assert.ok(ALIAS_REGEX.test('abcdefghij.abcdefghij'));
});

test('generar da un alias válido, con dos palabras distintas y libre', () => {
  const a = generateAlias(() => false);
  assert.ok(isValidAlias(a));
  const [x, y] = a.split('.');
  assert.notEqual(x, y);
  // Con el primero ocupado se elige otro.
  let n = 0;
  const rng = () => (n++ % 2 === 0 ? 0 : 0.5); // siempre la misma pareja (0, mitad)
  const ocupado = generateAlias(() => false, rng);
  assert.throws(() => generateAlias((alias) => alias === ocupado, rng, 5), /No se pudo/);
  assert.notEqual(generateAlias((alias) => alias === ocupado), ocupado);
});
