-- ─────────────────────────────────────────────────────────────────────────────
-- Tickets del asistente cargados en Trello.
--
-- El admin lee el ticket que armó el asistente y, si lo confirma, lo sube al tablero del equipo con un
-- botón. Esta tabla registra quién subió cada uno y el link de la tarjeta, y evita tarjetas repetidas
-- (doble clic, recarga de la página o dos pestañas): `ticket_id` es único. Una fila sin `trello_url` es
-- una carga en curso.
--
-- Tabla nueva: no toca filas existentes. RLS sin políticas, igual que el resto de public (migr. 071).
-- ─────────────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS assistant_tickets (
  id               SERIAL PRIMARY KEY,
  ticket_id        TEXT NOT NULL UNIQUE,
  conversation_id  INT REFERENCES assistant_conversations(id) ON DELETE SET NULL,
  admin_id         UUID NOT NULL,
  title            TEXT NOT NULL,
  trello_card_id   TEXT,
  trello_url       TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE assistant_tickets ENABLE ROW LEVEL SECURITY;
