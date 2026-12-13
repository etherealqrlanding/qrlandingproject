-- ─────────────────────────────────────────────────────────
-- Última conexión del recomendador (sellers.last_seen_at).
--
-- Por qué: el admin quiere saber, desde la ficha y la lista de recomendadores, si cada uno está usando el portal
-- ("En línea") y cuándo fue la última vez que entró (por ejemplo, para ver si aceptó la invitación o si dejó de
-- usarlo). El "En línea" sale de la conexión de avisos en vivo que el portal mantiene abierta (en memoria, sin base);
-- esta columna guarda el último momento en que se lo vio, para cuando ya no está conectado.
--
-- Se actualiza al usar el portal (como mucho una vez por minuto por recomendador) y al cerrarlo.
-- Filas existentes: quedan en NULL ("Nunca entró / sin datos"): no hay historia previa de conexiones que recuperar.
-- Ninguna columna congelada se modifica.
-- ─────────────────────────────────────────────────────────

ALTER TABLE sellers ADD COLUMN IF NOT EXISTS last_seen_at TIMESTAMPTZ;
