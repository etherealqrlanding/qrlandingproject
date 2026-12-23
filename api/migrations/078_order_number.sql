-- ─────────────────────────────────────────────────────────
-- Número de reserva: un entero correlativo desde 1000 (#1042) para nombrar una orden de palabra.
--
-- Por qué: el único identificador era un UUID (public_id). La gente se manejaba con sus primeros 8-12 caracteres
-- ("3F9A27C1"), ilegibles y fáciles de confundir al dictarlos por teléfono o WhatsApp. Con "#1042" el admin, el recomendador
-- y el cliente se entienden, y rastrear una orden es buscar un número.
--
-- NO reemplaza al UUID: public_id sigue siendo la referencia de Mercado Pago/Nautt/Payway, el link de verificación del
-- voucher y la URL del detalle. El número es solo una etiqueta para humanos: NUNCA da acceso a nada ni lo acepta ningún
-- endpoint público, porque al ser correlativo se puede adivinar.
--
-- Filas existentes: las órdenes ya creadas reciben su número por orden de creación (la más vieja es la #1000). Son
-- VALORES NUEVOS ASIGNADOS AQUÍ (no hay un número histórico); ninguna columna congelada (*_snapshot, *_used) se toca.
-- Las órdenes nuevas lo toman solas (DEFAULT de la secuencia, así ningún camino de alta se lo olvida). Puede haber saltos en
-- la numeración (una alta que se revierte consume número): el número identifica, no cuenta.
-- ─────────────────────────────────────────────────────────

CREATE SEQUENCE IF NOT EXISTS order_number_seq START WITH 1000 MINVALUE 1000;

ALTER TABLE orders ADD COLUMN IF NOT EXISTS order_number INTEGER;

-- Backfill: solo las que no tienen, desde 1000 (o a continuación de las ya numeradas si se corriera dos veces),
-- por orden de creación.
WITH base AS (SELECT COALESCE(MAX(order_number), 999) AS n FROM orders),
     pend AS (
       SELECT id, ROW_NUMBER() OVER (ORDER BY created_at, id) AS pos FROM orders WHERE order_number IS NULL
     )
UPDATE orders o SET order_number = base.n + pend.pos
  FROM pend, base
 WHERE o.id = pend.id;

-- La secuencia sigue a partir del mayor número usado. Con la tabla vacía (base nueva) el primero será el 1000: setval(999)
-- estaba fuera del rango de la secuencia (MINVALUE 1000) y rompía la migración, así que ahí se deja en 1000 sin consumirlo.
SELECT setval('order_number_seq',
              GREATEST((SELECT COALESCE(MAX(order_number), 1000) FROM orders), 1000),
              (SELECT MAX(order_number) IS NOT NULL FROM orders));

ALTER TABLE orders ALTER COLUMN order_number SET DEFAULT nextval('order_number_seq');
ALTER TABLE orders ALTER COLUMN order_number SET NOT NULL;
ALTER SEQUENCE order_number_seq OWNED BY orders.order_number;

CREATE UNIQUE INDEX IF NOT EXISTS orders_order_number_key ON orders (order_number);
