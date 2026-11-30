import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_SWITCHES, normalizeSwitches, validateSwitchChange, cardRouting, toPublicView, isMethodEnabled,
  isCardCheckoutEnabled, canOfferCardFallback, effectiveSwitches,
} from '../src/services/paymentMethodsLogic.ts';

const allConfigured = { mercadopago: true, pix: true, payway: true };

test('sin configuración guardada: Mercado Pago y PIX prendidos, Payway apagado (igual que antes)', () => {
  assert.deepEqual(normalizeSwitches(undefined), DEFAULT_SWITCHES);
  assert.deepEqual(normalizeSwitches(null), { mercadopago: true, pix: true, payway: false });
  assert.deepEqual(normalizeSwitches('basura'), DEFAULT_SWITCHES);
});

test('normalizeSwitches mezcla parcial y descarta valores que no son booleanos', () => {
  assert.deepEqual(normalizeSwitches({ mercadopago: false }), { mercadopago: false, pix: true, payway: false });
  assert.deepEqual(normalizeSwitches({ pix: 'false', payway: 1 }), DEFAULT_SWITCHES);
});

test('no se puede dejar todo apagado', () => {
  const err = validateSwitchChange(DEFAULT_SWITCHES, { mercadopago: false, pix: false, payway: false }, allConfigured);
  assert.match(err ?? '', /al menos un medio/);
});

test('se puede apagar Mercado Pago si queda otro medio prendido', () => {
  assert.equal(validateSwitchChange(DEFAULT_SWITCHES, { mercadopago: false, pix: true, payway: false }, allConfigured), null);
  assert.equal(validateSwitchChange({ mercadopago: true, pix: false, payway: true }, { mercadopago: false, pix: false, payway: true }, allConfigured), null);
});

test('no se puede prender un medio sin credenciales', () => {
  const err = validateSwitchChange(DEFAULT_SWITCHES, { mercadopago: true, pix: true, payway: true }, { ...allConfigured, payway: false });
  assert.match(err ?? '', /Payway: faltan sus credenciales|No se puede prender Payway/);
});

test('un medio YA prendido sin credenciales no bloquea guardar otros cambios', () => {
  const prev = { mercadopago: true, pix: true, payway: false };
  assert.equal(validateSwitchChange(prev, { mercadopago: true, pix: false, payway: false }, { mercadopago: true, pix: false, payway: false }), null);
});

test('ruteo de tarjeta: Mercado Pago primero y Payway de respaldo', () => {
  assert.deepEqual(cardRouting({ mercadopago: true, pix: false, payway: true }), { primary: 'mercadopago', fallback: 'payway' });
  assert.deepEqual(cardRouting({ mercadopago: true, pix: false, payway: false }), { primary: 'mercadopago', fallback: null });
  assert.deepEqual(cardRouting({ mercadopago: false, pix: false, payway: true }), { primary: 'payway', fallback: null });
  assert.deepEqual(cardRouting({ mercadopago: false, pix: true, payway: false }), { primary: null, fallback: null });
});

test('vista pública: "card" es uno solo aunque haya dos proveedores; PIX es independiente', () => {
  assert.deepEqual(toPublicView({ mercadopago: true, pix: true, payway: true }),
    { card: true, pix: true, card_primary: 'mercadopago', card_fallback: 'payway' });
  assert.deepEqual(toPublicView({ mercadopago: false, pix: true, payway: false }),
    { card: false, pix: true, card_primary: null, card_fallback: null });
});

test('isMethodEnabled', () => {
  assert.equal(isMethodEnabled({ mercadopago: false, pix: true, payway: false }, 'mercadopago'), false);
  assert.equal(isMethodEnabled({ mercadopago: false, pix: true, payway: false }, 'pix'), true);
});

test('checkout con tarjeta alcanza con que haya un proveedor prendido', () => {
  assert.equal(isCardCheckoutEnabled({ mercadopago: false, pix: true, payway: true }), true);
  assert.equal(isCardCheckoutEnabled({ mercadopago: true, pix: false, payway: false }), true);
  assert.equal(isCardCheckoutEnabled({ mercadopago: false, pix: true, payway: false }), false);
});

test('respaldo: solo si Payway está prendido y el intento fue con Mercado Pago', () => {
  const both = { mercadopago: true, pix: false, payway: true };
  assert.equal(canOfferCardFallback(both, { payment_method: 'mercadopago', card_provider: 'mercadopago' }), true);
  assert.equal(canOfferCardFallback(both, { payment_method: 'mercadopago', card_provider: 'payway' }), false);
  assert.equal(canOfferCardFallback(both, { payment_method: 'pix', card_provider: null }), false);
  assert.equal(canOfferCardFallback({ mercadopago: true, pix: true, payway: false }, { payment_method: 'mercadopago', card_provider: 'mercadopago' }), false);
});

test('🔴 un medio prendido sin credenciales no se le ofrece al cliente', () => {
  const sw = effectiveSwitches({ mercadopago: true, pix: true, payway: true }, { mercadopago: true, pix: false, payway: false });
  assert.deepEqual(sw, { mercadopago: true, pix: false, payway: false });
});

test('no se puede dejar prendido solo un medio que no funciona', () => {
  const prev = { mercadopago: true, pix: false, payway: true };
  assert.notEqual(validateSwitchChange(prev, { mercadopago: false, pix: false, payway: true }, { mercadopago: true, pix: true, payway: false }), null);
});

test('con un link de Payway ya emitido se puede volver a él', () => {
  const sw = { mercadopago: false, pix: true, payway: true };
  assert.equal(canOfferCardFallback(sw, { payment_method: 'mercadopago', card_provider: 'payway', payway_link: 'https://x' }), true);
});
