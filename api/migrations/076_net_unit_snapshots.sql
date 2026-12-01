-- ───────────────────────────────────────────────────────────────────────────
-- Neto por tipo de pasajero, congelado en la venta (auditoría de comisiones, 2026-12-01).
--
-- Al modificar una reserva en efectivo, el neto se escalaba en proporción al precio. Si adulto,
-- menor y traslado dejan márgenes distintos, la reserva modificada no daba lo mismo que una nueva
-- igual. Ahora cada venta guarda cuánto es el neto de un adulto, de un menor y del traslado, y las
-- modificaciones suman o restan exactamente eso.
--
-- Filas existentes: quedan en NULL A PROPÓSITO (sin backfill: esos netos no se conocen). Las ventas
-- viejas siguen con el cálculo proporcional y no cambia ningún importe ya guardado.
-- Con 6 decimales porque un neto cargado en pesos se convierte a dólares y se redondea recién en el total.
-- ───────────────────────────────────────────────────────────────────────────
ALTER TABLE order_items ADD COLUMN IF NOT EXISTS net_adult_usd_snapshot NUMERIC(14,6);
ALTER TABLE order_items ADD COLUMN IF NOT EXISTS net_child_usd_snapshot NUMERIC(14,6);
ALTER TABLE order_items ADD COLUMN IF NOT EXISTS net_transfer_usd_snapshot NUMERIC(14,6);

-- Ampliación que activa el traslado: el neto del traslado se congela al crearla, igual que su precio.
ALTER TABLE order_addons ADD COLUMN IF NOT EXISTS net_transfer_unit_usd_snapshot NUMERIC(14,6);
