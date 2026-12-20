import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pickText } from '../src/lib/localizedContent.ts';

test('cada idioma muestra su texto', () => {
  const t = { es: 'hola', en: 'hello', pt: 'olá' };
  assert.equal(pickText('es', t), 'hola');
  assert.equal(pickText('en', t), 'hello');
  assert.equal(pickText('pt', t), 'olá');
});

test('si falta el idioma elegido, se muestra el español', () => {
  assert.equal(pickText('pt', { es: 'hola', en: 'hello', pt: '' }), 'hola');
  assert.equal(pickText('en', { es: 'hola', en: '  ' }), 'hola');
  assert.equal(pickText('pt', { es: 'hola' }), 'hola');
});
