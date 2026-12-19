-- ─────────────────────────────────────────────────────────
-- Avisos push en el celular (PWA instalada) del recomendador y del admin.
--
-- Cada fila es UN dispositivo que activó los avisos: el navegador entrega una "suscripción" (endpoint + claves)
-- y con ella la API puede avisarle aunque la app esté cerrada. Un recomendador o admin puede tener varios
-- dispositivos. Un endpoint es único: si el mismo dispositivo se vuelve a suscribir con otra cuenta, la fila
-- pasa a esa cuenta. Las filas de dispositivos que ya no existen se borran solas cuando el servicio de push
-- responde 404/410.
--
-- Tabla nueva, sin tocar datos existentes. Sin políticas: la API es dueña de la tabla (ver 071_enable_rls_public).
-- ─────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS push_subscriptions (
  id            SERIAL PRIMARY KEY,
  kind          TEXT NOT NULL CHECK (kind IN ('seller', 'admin')),
  seller_id     INT  REFERENCES sellers(id) ON DELETE CASCADE,
  admin_id      UUID REFERENCES admin_users(id) ON DELETE CASCADE,
  endpoint      TEXT NOT NULL UNIQUE,
  p256dh        TEXT NOT NULL,
  auth          TEXT NOT NULL,
  user_agent    TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_sent_at  TIMESTAMPTZ,
  CHECK ((kind = 'seller' AND seller_id IS NOT NULL AND admin_id IS NULL)
      OR (kind = 'admin'  AND admin_id  IS NOT NULL AND seller_id IS NULL))
);

CREATE INDEX IF NOT EXISTS idx_push_subs_seller ON push_subscriptions(seller_id) WHERE seller_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_push_subs_admin  ON push_subscriptions(admin_id)  WHERE admin_id  IS NOT NULL;

ALTER TABLE push_subscriptions ENABLE ROW LEVEL SECURITY;
