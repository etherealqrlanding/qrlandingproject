import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aliasFromPath, asAlias, isAlias, isValidRef, normalizeAlias } from '../src/lib/referral.ts';
import { ALIAS_REGEX, isValidAlias, normalizeAlias as normalizeServidor, FILE_EXTENSIONS } from '../../../api/src/services/sellerAliasLogic.ts';

test('el alias se reconoce escrito como lo dicten o lo tipeen', () => {
  assert.equal(asAlias('foco.toro'), 'foco.toro');
  assert.equal(asAlias('Foco Toró'), 'foco.toro');
  assert.equal(asAlias(' poder rocío '), 'poder.rocio');
});

test('un código viejo NO es un alias y sigue siendo un código válido', () => {
  for (const codigo of ['HOT-8B6E', 'AGE-LSAU', 'DEVLOCAL', 'abc']) {
    assert.equal(asAlias(codigo), null, codigo);
    assert.ok(isValidRef(codigo), codigo);
  }
  assert.ok(!isAlias('foco'));
  assert.ok(!isAlias('foco.toro.luna'));
});

test('solo una ruta de un segmento con punto es un alias', () => {
  assert.equal(aliasFromPath('/foco.toro'), 'foco.toro');
  assert.equal(aliasFromPath('/Foco.Toro/'), 'foco.toro');
  assert.equal(aliasFromPath('/poder.roc%C3%ADo'), 'poder.rocio');
  for (const ruta of ['/', '/shows', '/shows/x.y', '/admin/login', '/seller', '/checkout/success', '/logo.png', '/favicon.ico', '/nosotros']) {
    assert.equal(aliasFromPath(ruta), null, ruta);
  }
});

test('el front y el servidor entienden el alias igual', () => {
  for (const e of FILE_EXTENSIONS) assert.ok(!isAlias(`foco.${e}`), e);
  assert.equal(isAlias('abcdefghij.abcdefghij'), ALIAS_REGEX.test('abcdefghij.abcdefghij'));
  for (const s of ['Foco.Toro', '  poder.rocío ', 'foco toro', 'foco-toro', '/foco.toro/', 'foco..toro', 'FOCÓ_TORÓ', 'hot-123', 'x', 'foco.toro.luna', 'foco.t0ro', 'foco.css', 'AGE-LSAU']) {
    assert.equal(normalizeAlias(s), normalizeServidor(s), s);
    assert.equal(isAlias(normalizeAlias(s)), isValidAlias(normalizeServidor(s)), s);
  }
});
