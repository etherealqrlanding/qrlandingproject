-- ─────────────────────────────────────────────────────────────────────────────
-- 088 · Qué ve el pasajero al escanear el QR de un recomendador
--
-- Hasta hoy el cartel de bienvenida usaba `sellers.name` (nombre interno / razón social) y el Perfil (`kind`, que es un
-- dato de COMISIÓN) para armar la etiqueta y el mensaje: repetía el hotel 3 veces, mostraba datos internos ("Habitaciones",
-- "Recepción") y siempre decía que el hotel recomendaba, aunque a veces el conserje lo hace por su cuenta.
--
-- Se separa lo interno de lo público con dos columnas:
--   · welcome_mode : 'neutro' (no afirma nada), 'hotel' (el hotel avala y se lo nombra) o 'conserje' (lo recomienda la persona,
--                    sin nombrar al hotel). Por defecto 'neutro'.
--   · public_name  : el ÚNICO nombre que ve el pasajero (máx. 40). Obligatorio solo en 'hotel'.
-- `name` queda solo para uso interno. El Perfil sigue definiendo comisión y liquidación y ya no define el mensaje.
--
-- Filas existentes: TODAS quedan en 'neutro' (lo más seguro: no afirma nada que no sepamos), salvo REC-3I7L
-- (Hotel Carsson - Habitaciones), que pasa a 'hotel' con nombre visible "Hotel Carsson": el hotel sí avala y ya hay
-- tarjetas impresas con ese QR. El código (`code`) no se toca: los QR impresos siguen valiendo. Idempotente.
-- ─────────────────────────────────────────────────────────────────────────────

ALTER TABLE sellers ADD COLUMN IF NOT EXISTS welcome_mode TEXT NOT NULL DEFAULT 'neutro';
ALTER TABLE sellers ADD COLUMN IF NOT EXISTS public_name TEXT;

ALTER TABLE sellers DROP CONSTRAINT IF EXISTS sellers_welcome_mode_check;
ALTER TABLE sellers ADD CONSTRAINT sellers_welcome_mode_check CHECK (welcome_mode IN ('neutro', 'hotel', 'conserje'));

ALTER TABLE sellers DROP CONSTRAINT IF EXISTS sellers_public_name_check;
ALTER TABLE sellers ADD CONSTRAINT sellers_public_name_check CHECK (
  (public_name IS NULL OR char_length(btrim(public_name)) BETWEEN 1 AND 40)
  AND (welcome_mode <> 'hotel' OR public_name IS NOT NULL)
);

-- Única excepción: el hotel que ya imprimió tarjetas. Solo si todavía está en el valor por defecto (re-correrla no pisa
-- una edición posterior del admin).
UPDATE sellers
   SET welcome_mode = 'hotel', public_name = 'Hotel Carsson'
 WHERE code = 'REC-3I7L' AND welcome_mode = 'neutro' AND public_name IS NULL;
