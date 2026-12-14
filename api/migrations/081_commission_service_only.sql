-- ─────────────────────────────────────────────────────────
-- La comisión ONLINE (tarjeta y PIX) pasa a calcularse solo sobre el servicio (adultos × precio adulto +
-- menores × precio menor), sin el traslado (pedido del 14/12). Ej.: 2 adultos a USD 108 con traslado a
-- USD 12 por persona → el 20 % va sobre USD 216, no sobre USD 240. Efectivo no cambia (rinde el neto).
--
-- Por qué una columna: las ventas que ya existen se calcularon sobre el total CON traslado y esa comisión
-- está congelada (no se recalcula). Pero si una de ellas se reduce, se amplía o se reintegra después, hay
-- que seguir usando SU regla; si no, la comisión daría un salto. Esta marca dice con qué regla se calculó
-- cada venta:
--   FALSE (default) = regla vieja: % × total cobrado. Es lo que quedan todas las filas existentes.
--   TRUE            = regla nueva: % × servicio. La ponen las ventas online creadas desde esta versión.
-- No se modifica ningún valor histórico de comisión, neto ni tipo de cambio.
-- ─────────────────────────────────────────────────────────

ALTER TABLE order_attributions
  ADD COLUMN IF NOT EXISTS commission_service_only BOOLEAN NOT NULL DEFAULT FALSE;
