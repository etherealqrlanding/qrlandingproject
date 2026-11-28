-- ─────────────────────────────────────────────────────────────────────────────
-- Asistente IA del admin (Claude Managed Agents), fase 1: solo lectura.
--
-- assistant_conversations: una conversación del chat flotante del panel. Cada una corresponde a
--   una sesión de Managed Agents (session_id) que guarda el historial del lado de Anthropic.
-- assistant_log: registro de auditoría de cada pregunta del admin y de cada consulta que hizo el
--   asistente (qué herramienta, con qué datos y si falló). Sirve para revisar qué se le mostró a
--   quién, y para el límite diario de preguntas por admin.
--
-- Tablas nuevas: no toca filas existentes. RLS sin políticas, igual que el resto de public
-- (migr. 071): solo la API (dueña de las tablas) accede.
-- ─────────────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS assistant_conversations (
  id               SERIAL PRIMARY KEY,
  public_id        UUID NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  admin_id         UUID NOT NULL REFERENCES admin_users(id) ON DELETE CASCADE,
  session_id       TEXT NOT NULL UNIQUE,
  title            TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_message_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_assistant_conversations_admin
  ON assistant_conversations (admin_id, last_message_at DESC);

CREATE TABLE IF NOT EXISTS assistant_log (
  id               SERIAL PRIMARY KEY,
  conversation_id  INT REFERENCES assistant_conversations(id) ON DELETE CASCADE,
  admin_id         UUID NOT NULL,
  kind             TEXT NOT NULL CHECK (kind IN ('question', 'tool', 'error')),
  tool_name        TEXT,
  detail           JSONB,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_assistant_log_admin_day
  ON assistant_log (admin_id, created_at) WHERE kind = 'question';

ALTER TABLE assistant_conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE assistant_log ENABLE ROW LEVEL SECURITY;
