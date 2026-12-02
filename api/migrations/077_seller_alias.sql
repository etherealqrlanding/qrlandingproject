-- ─────────────────────────────────────────────────────────
-- Alias de recomendador: dos palabras con un punto (foco.toro).
--
-- Por qué: el código actual (HOT-123) es difícil de memorizar y de dictar. El recomendador le dice al cliente
-- "entrá a tangoqr.net/foco.toro". El alias es la forma principal de identificarlo en el panel, el portal y el QR.
--
-- El código viejo (sellers.code) NO se toca y sigue valiendo para siempre: hay QR impresos y cookies de 30 días.
--
-- Filas existentes: cada recomendador recibe un alias al azar y único (VALORES NUEVOS GENERADOS AQUÍ, no son datos
-- históricos; el admin puede editarlos o regenerarlos desde el panel). Los recomendadores nuevos lo reciben
-- solos por el trigger, así ningún camino de alta (panel, scripts, importaciones) deja a uno sin alias.
--
-- La lista de palabras está copiada de api/src/services/sellerAliasLogic.ts: un test exige que coincidan.
-- ─────────────────────────────────────────────────────────

ALTER TABLE sellers ADD COLUMN IF NOT EXISTS alias TEXT;

CREATE OR REPLACE FUNCTION generate_seller_alias() RETURNS TEXT
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $fn$
DECLARE
  words TEXT[] := ARRAY[
    'toro', 'zorro', 'gato', 'perro', 'lobo', 'oso', 'tigre', 'leon', 'puma', 'jaguar', 'condor', 'halcon', 
    'aguila', 'gorrion', 'cisne', 'pato', 'ciervo', 'caballo', 'yegua', 'potro', 'vaca', 'oveja', 'cabra', 
    'conejo', 'ardilla', 'delfin', 'ballena', 'foca', 'tortuga', 'mono', 'tucan', 'loro', 'colibri', 'mariposa', 
    'abeja', 'hormiga', 'grillo', 'sol', 'luna', 'mar', 'rio', 'cielo', 'nube', 'viento', 'fuego', 'tierra', 
    'monte', 'valle', 'campo', 'selva', 'isla', 'playa', 'arena', 'roca', 'piedra', 'lago', 'bosque', 'nieve', 
    'lluvia', 'rocio', 'brisa', 'trueno', 'rayo', 'estrella', 'cometa', 'aurora', 'alba', 'ocaso', 'bahia', 
    'cerro', 'sierra', 'pampa', 'llano', 'laguna', 'cascada', 'arroyo', 'flor', 'rosa', 'lirio', 'jazmin', 
    'laurel', 'cedro', 'pino', 'roble', 'olivo', 'mango', 'limon', 'naranja', 'durazno', 'cereza', 'manzana', 
    'pera', 'uva', 'higo', 'trigo', 'maiz', 'menta', 'salvia', 'romero', 'tomillo', 'foco', 'poder', 'farol', 
    'puente', 'ancla', 'vela', 'faro', 'brujula', 'timon', 'reloj', 'llave', 'campana', 'guitarra', 'violin', 
    'piano', 'bandoneon', 'tango', 'milonga', 'vals', 'compas', 'ritmo', 'acorde', 'sombra', 'espejo', 'cuadro', 
    'mapa', 'barco', 'tren', 'globo', 'rojo', 'azul', 'verde', 'dorado', 'plata', 'negro', 'blanco', 'claro', 
    'suave', 'fuerte', 'rapido', 'bravo', 'noble', 'sabio', 'feliz', 'alegre', 'dulce'
  ];
  n INT := array_length(words, 1);
  a TEXT;
  b TEXT;
  cand TEXT;
  tries INT := 0;
BEGIN
  LOOP
    a := words[1 + floor(random() * n)::int];
    b := words[1 + floor(random() * n)::int];
    cand := a || '.' || b;
    EXIT WHEN a <> b AND NOT EXISTS (SELECT 1 FROM sellers WHERE alias = cand);
    tries := tries + 1;
    IF tries > 500 THEN RAISE EXCEPTION 'No se pudo generar un alias libre'; END IF;
  END LOOP;
  RETURN cand;
END
$fn$;

-- Backfill: solo a quienes todavía no tienen (se puede correr dos veces).
DO $bf$
DECLARE s RECORD;
BEGIN
  FOR s IN SELECT id FROM sellers WHERE alias IS NULL ORDER BY id LOOP
    UPDATE sellers SET alias = generate_seller_alias() WHERE id = s.id;
  END LOOP;
END
$bf$;

CREATE OR REPLACE FUNCTION sellers_set_alias() RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $tr$
BEGIN
  IF NEW.alias IS NULL THEN NEW.alias := generate_seller_alias(); END IF;
  RETURN NEW;
END
$tr$;

DROP TRIGGER IF EXISTS trg_sellers_set_alias ON sellers;
CREATE TRIGGER trg_sellers_set_alias BEFORE INSERT ON sellers
  FOR EACH ROW EXECUTE FUNCTION sellers_set_alias();

ALTER TABLE sellers ALTER COLUMN alias SET NOT NULL;

-- Formato: dos palabras (letras sin tilde) separadas por un punto. Sin punto en ninguna ruta de la web, un alias nunca
-- puede chocar con /shows, /admin, /seller, etc.
DO $ck$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'sellers_alias_format') THEN
    ALTER TABLE sellers ADD CONSTRAINT sellers_alias_format CHECK (alias ~ '^[a-z]{3,10}\.[a-z]{3,10}$');
  END IF;
END
$ck$;

CREATE UNIQUE INDEX IF NOT EXISTS sellers_alias_key ON sellers (alias);
