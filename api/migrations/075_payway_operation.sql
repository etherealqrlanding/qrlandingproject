-- ─────────────────────────────────────────────────────────
-- Payway: referencia del cobro.
--
-- Payway no manda un aviso confiable ni devuelve nuestro identificador en el pago. Lo único que
-- une un pago con una reserva es el operation_id que entrega al crear el link: con él se consulta
-- el historial. Se guarda en la reserva temporal y pasa a la orden, también cuando el cliente
-- terminó pagando por Mercado Pago (el link de Payway sigue vivo 24 h y hay que vigilarlo para
-- detectar un doble cobro).
--
-- Filas existentes: quedan en NULL (nunca tuvieron cobro por Payway). Las columnas no son
-- sensibles a comisiones ni tipos de cambio.
-- ─────────────────────────────────────────────────────────

ALTER TABLE checkout_holds
  ADD COLUMN IF NOT EXISTS payway_operation_id TEXT,
  ADD COLUMN IF NOT EXISTS payway_link TEXT;

ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS payway_operation_id TEXT;

CREATE INDEX IF NOT EXISTS orders_payway_operation_idx
  ON orders (created_at) WHERE payway_operation_id IS NOT NULL;
