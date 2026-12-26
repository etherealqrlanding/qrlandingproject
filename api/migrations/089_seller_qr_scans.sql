-- ─────────────────────────────────────────────────────────────────────────────
-- 089 · Contador de escaneos del QR de cada recomendador
--
-- El recomendador quiere saber si su QR se usa, aunque todavía no haya ventas. Hasta hoy los escaneos no se guardaban.
--
-- Una fila por recomendador y por día (de Buenos Aires) con el TOTAL de escaneos. A propósito no se guarda nada del
-- turista (ni IP, ni dispositivo, ni hora): solo se suma uno.
--
-- `qr_scans_since`: desde qué día se cuenta. Sin este dato, los días anteriores parecerían días con cero escaneos.
--
-- Tabla y ajuste nuevos, sin tocar datos existentes. Se puede correr dos veces: no pisa la fecha ya guardada.
-- Sin políticas: la API es dueña de la tabla (ver 071_enable_rls_public).
-- ─────────────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS seller_qr_scans (
  seller_id  INT  NOT NULL REFERENCES sellers(id) ON DELETE CASCADE,
  day        DATE NOT NULL,
  scans      INT  NOT NULL DEFAULT 0 CHECK (scans >= 0),
  PRIMARY KEY (seller_id, day)
);

ALTER TABLE seller_qr_scans ENABLE ROW LEVEL SECURITY;

INSERT INTO settings (key, value, description)
VALUES (
  'qr_scans_since',
  to_jsonb(to_char(NOW() AT TIME ZONE 'America/Argentina/Buenos_Aires', 'YYYY-MM-DD')),
  'Desde qué día se cuentan los escaneos del QR de los recomendadores. Lo escribe la migración 089.'
)
ON CONFLICT (key) DO NOTHING;
