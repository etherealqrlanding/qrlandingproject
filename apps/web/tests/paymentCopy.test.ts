import { test } from 'node:test';
import assert from 'node:assert/strict';
import { payKey, howToBookStep3, cardTextKey } from '../src/lib/paymentCopy.ts';

test('payKey elige la variante según los medios disponibles', () => {
  assert.equal(payKey('product.secure_payment', { cardOn: true, pixOn: true }), 'product.secure_payment_card');
  assert.equal(payKey('product.secure_payment', { cardOn: true, pixOn: false }), 'product.secure_payment_card_only');
  assert.equal(payKey('product.secure_payment', { cardOn: false, pixOn: true }), 'product.secure_payment_pix_only');
  assert.equal(payKey('product.secure_payment', { cardOn: false, pixOn: false }), 'product.secure_payment_cash_only');
});

const fakeT = (key: string, opts?: Record<string, unknown>) =>
  key === 'payment_methods.name_card' ? 'tarjeta'
    : key === 'payment_methods.name_cash' ? 'efectivo'
      : key === 'product.how_to_book_step3_pay' ? `Pagá con ${opts?.methods}`
        : key;

test('paso 3 nombra solo los medios habilitados', () => {
  assert.equal(howToBookStep3(fakeT, 'es', { cardOn: true, pixOn: true }, true), 'Pagá con tarjeta, PIX o efectivo');
  assert.equal(howToBookStep3(fakeT, 'es', { cardOn: true, pixOn: false }, false), 'Pagá con tarjeta');
  assert.equal(howToBookStep3(fakeT, 'es', { cardOn: false, pixOn: true }, true), 'Pagá con PIX o efectivo');
  assert.equal(howToBookStep3(fakeT, 'es', { cardOn: false, pixOn: false }, true), 'product.how_to_book_step3_cash_only');
});

test('paso 3 en inglés y portugués usa el conector del idioma', () => {
  const t = (key: string, opts?: Record<string, unknown>) =>
    key === 'payment_methods.name_card' ? 'card' : key === 'payment_methods.name_cash' ? 'cash'
      : `Pay with ${opts?.methods}`;
  assert.match(howToBookStep3(t, 'en', { cardOn: true, pixOn: true }, true), /card, PIX,? or cash/);
  const tp = (key: string, opts?: Record<string, unknown>) =>
    key === 'payment_methods.name_card' ? 'cartão' : key === 'payment_methods.name_cash' ? 'dinheiro'
      : `Pague com ${opts?.methods}`;
  assert.equal(howToBookStep3(tp, 'pt', { cardOn: true, pixOn: true }, true), 'Pague com cartão, PIX ou dinheiro');
});

test('con Payway cobrando la tarjeta no se promete "dinero en cuenta" (es de Mercado Pago)', () => {
  assert.equal(cardTextKey('checkout.mp_redirect_note', 'payway'), 'checkout.mp_redirect_note_noaccount');
  assert.equal(cardTextKey('checkout.mp_redirect_note', 'mercadopago'), 'checkout.mp_redirect_note');
});
