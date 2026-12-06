-- ─────────────────────────────────────────────────────────
-- QR y links permanentes: lo que ya se imprimió o se mandó no puede dejar de andar.
--
-- Por qué: los flyers y panfletos llevan un QR que apunta a una dirección con el código (o el alias) del recomendador. Si esa
-- dirección deja de valer, hay que reimprimir. Tres cosas podían romperla:
--   1) Cambiar el alias: el anterior dejaba de funcionar. Ahora se guarda en seller_alias_history y SIGUE valiendo para siempre
--      (y nadie más puede tomarlo).
--   2) Borrar a un recomendador y crear otro con el mismo código: el QR impreso le acreditaría las ventas a otra persona. Ahora
--      el código de un recomendador borrado queda retirado (retired_seller_codes) y no se puede volver a usar.
--   3) (en la API) cambiar el código por una llamada directa, y borrar con ventas: se bloquean en el servidor.
--
-- Filas existentes: no se toca ninguna; las dos tablas arrancan vacías. Ninguna columna congelada se modifica.
-- ─────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS seller_alias_history (
  alias       TEXT PRIMARY KEY,
  seller_id   INTEGER NOT NULL REFERENCES sellers(id) ON DELETE CASCADE,
  replaced_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS seller_alias_history_seller_idx ON seller_alias_history (seller_id);
ALTER TABLE seller_alias_history ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS retired_seller_codes (
  code       TEXT PRIMARY KEY,
  retired_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE retired_seller_codes ENABLE ROW LEVEL SECURITY;

-- Cambio de alias: el anterior pasa al historial (sigue valiendo); no se puede tomar el que tuvo otro recomendador.
CREATE OR REPLACE FUNCTION sellers_track_alias() RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $tr$
BEGIN
  IF NEW.alias IS DISTINCT FROM OLD.alias THEN
    IF EXISTS (SELECT 1 FROM seller_alias_history WHERE alias = NEW.alias AND seller_id <> NEW.id) THEN
      RAISE EXCEPTION 'Ese alias perteneció a otro recomendador y no se puede reutilizar' USING ERRCODE = '23505', CONSTRAINT = 'sellers_alias_historial';
    END IF;
    -- Si vuelve a uno suyo anterior, deja de ser "historial" y pasa a ser el vigente.
    DELETE FROM seller_alias_history WHERE alias = NEW.alias AND seller_id = NEW.id;
    INSERT INTO seller_alias_history (alias, seller_id) VALUES (OLD.alias, OLD.id) ON CONFLICT (alias) DO NOTHING;
  END IF;
  RETURN NEW;
END
$tr$;

DROP TRIGGER IF EXISTS trg_sellers_track_alias ON sellers;
CREATE TRIGGER trg_sellers_track_alias BEFORE UPDATE OF alias ON sellers
  FOR EACH ROW EXECUTE FUNCTION sellers_track_alias();

-- Código retirado: al borrar un recomendador su código queda reservado para siempre.
CREATE OR REPLACE FUNCTION sellers_retire_code() RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $tr$
BEGIN
  INSERT INTO retired_seller_codes (code) VALUES (OLD.code) ON CONFLICT (code) DO NOTHING;
  RETURN OLD;
END
$tr$;

DROP TRIGGER IF EXISTS trg_sellers_retire_code ON sellers;
CREATE TRIGGER trg_sellers_retire_code BEFORE DELETE ON sellers
  FOR EACH ROW EXECUTE FUNCTION sellers_retire_code();

-- Alta: no se puede usar un código retirado ni un alias que ya tuvo otro recomendador; si el alias se genera solo, evita los
-- del historial. Reemplaza al trigger de la migración 077 (misma función de generación, ahora con estas guardas).
CREATE OR REPLACE FUNCTION sellers_set_alias() RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $tr$
DECLARE
  tries INT := 0;
BEGIN
  IF EXISTS (SELECT 1 FROM retired_seller_codes WHERE code = NEW.code) THEN
    RAISE EXCEPTION 'Ese código perteneció a un recomendador borrado y no se puede reutilizar' USING ERRCODE = '23505', CONSTRAINT = 'sellers_code_retirado';
  END IF;
  IF NEW.alias IS NULL THEN
    LOOP
      NEW.alias := generate_seller_alias();
      EXIT WHEN NOT EXISTS (SELECT 1 FROM seller_alias_history WHERE alias = NEW.alias);
      tries := tries + 1;
      IF tries > 100 THEN RAISE EXCEPTION 'No se pudo generar un alias libre'; END IF;
    END LOOP;
  ELSIF EXISTS (SELECT 1 FROM seller_alias_history WHERE alias = NEW.alias) THEN
    RAISE EXCEPTION 'Ese alias perteneció a otro recomendador y no se puede reutilizar' USING ERRCODE = '23505', CONSTRAINT = 'sellers_alias_historial';
  END IF;
  RETURN NEW;
END
$tr$;
