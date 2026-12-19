import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  adminCategory, DEFAULT_PREFERENCES, decidePush, isQuietNow, minutesInBuenosAires, parsePreferences, sellerCategory,
} from '../src/services/pushPreferencesLogic.js';

// 03:00 UTC = 00:00 en Buenos Aires (sin horario de verano).
const baires = (h: number, m = 0) => new Date(Date.UTC(2026, 11, 19, h + 3, m));

test('la hora se mide en Buenos Aires, no en UTC', () => {
  assert.equal(minutesInBuenosAires(baires(0, 0)), 0);
  assert.equal(minutesInBuenosAires(baires(23, 30)), 23 * 60 + 30);
  assert.equal(minutesInBuenosAires(baires(9, 5)), 9 * 60 + 5);
});

test('"no molestar" que cruza la medianoche: vale a la noche y a la madrugada, no de día', () => {
  const q = { enabled: true, from: '22:00', to: '08:00' };
  assert.equal(isQuietNow(baires(23, 0), q), true);
  assert.equal(isQuietNow(baires(2, 0), q), true);
  assert.equal(isQuietNow(baires(7, 59), q), true);
  assert.equal(isQuietNow(baires(8, 0), q), false);
  assert.equal(isQuietNow(baires(15, 0), q), false);
  assert.equal(isQuietNow(baires(21, 59), q), false);
  assert.equal(isQuietNow(baires(22, 0), q), true);
});

test('"no molestar" dentro del mismo día, apagado o sin ventana: no silencia fuera de su horario', () => {
  assert.equal(isQuietNow(baires(13, 0), { enabled: true, from: '12:00', to: '14:00' }), true);
  assert.equal(isQuietNow(baires(14, 0), { enabled: true, from: '12:00', to: '14:00' }), false);
  assert.equal(isQuietNow(baires(23, 0), { enabled: false, from: '22:00', to: '08:00' }), false);
  assert.equal(isQuietNow(baires(23, 0), { enabled: true, from: '10:00', to: '10:00' }), false);
});

test('sin preferencias guardadas todo se manda', () => {
  assert.equal(decidePush(DEFAULT_PREFERENCES, 'ventas', baires(3)), 'send');
});

test('una categoría apagada no se manda; una que falta cuenta como prendida', () => {
  const p = { categories: { ventas: false }, quiet: { enabled: false, from: '22:00', to: '08:00' } };
  assert.equal(decidePush(p, 'ventas', baires(12)), 'category_off');
  assert.equal(decidePush(p, 'cobros', baires(12)), 'send');
});

test('en "no molestar" no se manda, salvo lo urgente', () => {
  const p = { categories: {}, quiet: { enabled: true, from: '22:00', to: '08:00' } };
  assert.equal(decidePush(p, 'ventas', baires(1)), 'quiet');
  assert.equal(decidePush(p, 'alertas', baires(1), { bypassQuiet: true }), 'send');
  // Aunque sea urgente, una categoría apagada sigue apagada.
  assert.equal(decidePush({ ...p, categories: { alertas: false } }, 'alertas', baires(1), { bypassQuiet: true }), 'category_off');
});

test('cada tipo de aviso cae en una categoría conocida', () => {
  assert.equal(sellerCategory('order_paid'), 'ventas');
  assert.equal(sellerCategory('order_expiring'), 'cobros');
  assert.equal(sellerCategory('order_changed_by_admin'), 'cambios');
  assert.equal(sellerCategory('net_settled'), 'liquidaciones');
  assert.equal(sellerCategory('algo_nuevo'), 'otros');
  assert.equal(adminCategory('order_paid'), 'ventas');
  assert.equal(adminCategory('order_cancelled'), 'cancelaciones');
  assert.equal(adminCategory('urgent_alert'), 'alertas');
  assert.equal(adminCategory('email_undelivered'), 'alertas');
});

test('parsePreferences acepta lo válido y rechaza categorías desconocidas u horarios mal escritos', () => {
  const ok = { categories: { ventas: false }, quiet: { enabled: true, from: '22:00', to: '08:00' } };
  assert.deepEqual(parsePreferences(ok, 'seller'), ok);
  assert.equal(parsePreferences({ ...ok, categories: { inventada: true } }, 'seller'), null);
  assert.equal(parsePreferences({ ...ok, categories: { cobros: true } }, 'admin'), null); // 'cobros' no existe para el admin
  assert.equal(parsePreferences({ ...ok, quiet: { enabled: true, from: '25:00', to: '08:00' } }, 'seller'), null);
  assert.equal(parsePreferences({ ...ok, quiet: { enabled: 'si', from: '22:00', to: '08:00' } }, 'seller'), null);
  assert.equal(parsePreferences({ categories: { ventas: 'no' }, quiet: ok.quiet }, 'seller'), null);
  assert.equal(parsePreferences(null, 'seller'), null);
  assert.deepEqual(parsePreferences({ quiet: ok.quiet }, 'seller'), { categories: {}, quiet: ok.quiet });
});
