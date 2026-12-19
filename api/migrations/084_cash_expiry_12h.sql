-- ─────────────────────────────────────────────────────────
-- Las reservas en efectivo sin cobrar caducan a las 12 h (antes 24 h).
--
-- Para no romperle la promesa a quien ya reservó: la regla nueva rige solo para las reservas (y ampliaciones)
-- creadas DESDE este momento. Las que ya estaban pendientes cuando se aplicó esta migración conservan sus 24 h
-- (el cliente y el recomendador ya habían leído "24 horas" en sus mails). Este momento queda guardado en un ajuste
-- y el barrido de caducidad lo usa para decidir cuál de los dos plazos le toca a cada una.
--
-- Solo agrega un ajuste. No toca órdenes, comisiones, netos ni tipos de cambio. Se puede correr dos veces: la segunda
-- no pisa el momento ya guardado.
-- ─────────────────────────────────────────────────────────

INSERT INTO settings (key, value, description)
VALUES (
  'cash_expiry_12h_since',
  to_jsonb(to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')),
  'Desde cuándo las reservas en efectivo sin cobrar caducan a las 12 h (las anteriores conservan 24 h). Lo escribe la migración 084.'
)
ON CONFLICT (key) DO NOTHING;
