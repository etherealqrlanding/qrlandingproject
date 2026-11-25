-- ─────────────────────────────────────────────────────────
-- Proveedor de tarjeta (Mercado Pago o Payway) separado del medio de pago.
--
-- payment_method sigue valiendo 'mercadopago' para TODO cobro con tarjeta online (así las
-- cuentas de ventas y comisiones, que filtran por ese valor, no cambian). card_provider dice
-- quién cobró realmente: hace falta para saber a quién reembolsar y qué webhook aplicar.
-- ─────────────────────────────────────────────────────────

ALTER TABLE checkout_holds
  ADD COLUMN IF NOT EXISTS card_provider TEXT CHECK (card_provider IN ('mercadopago', 'payway'));

ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS card_provider TEXT CHECK (card_provider IN ('mercadopago', 'payway'));

-- Todo lo cobrado hasta hoy con tarjeta fue por Mercado Pago.
UPDATE orders SET card_provider = 'mercadopago' WHERE payment_method = 'mercadopago' AND card_provider IS NULL;
UPDATE checkout_holds SET card_provider = 'mercadopago' WHERE payment_method = 'mercadopago' AND card_provider IS NULL;
