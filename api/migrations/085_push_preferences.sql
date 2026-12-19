-- ─────────────────────────────────────────────────────────
-- Preferencias de los avisos push por persona (recomendador o admin): qué tipos de aviso quiere recibir y un horario
-- de "no molestar". Es por CUENTA, no por dispositivo: lo que elige vale para todos sus celulares.
--
-- Sin fila = todo prendido y sin horario de no molestar (como funcionaba hasta ahora). Tabla nueva, no toca datos
-- existentes. Sin políticas: la API es dueña de la tabla (ver 071_enable_rls_public).
-- ─────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS push_preferences (
  id             SERIAL PRIMARY KEY,
  kind           TEXT NOT NULL CHECK (kind IN ('seller', 'admin')),
  seller_id      INT  UNIQUE REFERENCES sellers(id) ON DELETE CASCADE,
  admin_id       UUID UNIQUE REFERENCES admin_users(id) ON DELETE CASCADE,
  -- { "ventas": false, ... }: solo se guarda lo que la persona apagó o prendió; lo que falta cuenta como prendido.
  categories     JSONB NOT NULL DEFAULT '{}'::jsonb,
  quiet_enabled  BOOLEAN NOT NULL DEFAULT FALSE,
  quiet_from     TEXT NOT NULL DEFAULT '22:00' CHECK (quiet_from ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  quiet_to       TEXT NOT NULL DEFAULT '08:00' CHECK (quiet_to   ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK ((kind = 'seller' AND seller_id IS NOT NULL AND admin_id IS NULL)
      OR (kind = 'admin'  AND admin_id  IS NOT NULL AND seller_id IS NULL))
);

ALTER TABLE push_preferences ENABLE ROW LEVEL SECURITY;
