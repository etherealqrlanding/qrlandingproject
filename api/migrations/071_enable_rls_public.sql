-- ─────────────────────────────────────────────────────────
-- Cierra la API REST (PostgREST) de Supabase sobre nuestras tablas.
--
-- Por qué: Supabase expone el schema `public` por su API REST a las claves `anon` y
-- `authenticated`. La clave anon viaja en el JS del front (VITE_SUPABASE_ANON_KEY, la usamos solo
-- para Auth y Storage). Con RLS apagado, cualquiera con esa clave podía LEER Y MODIFICAR todas las
-- filas: órdenes, vendedores, admin_users, PINs, tokens de acción, settings (markup, medios de
-- pago). El advisor de Supabase lo marcó como ERROR en 23 tablas (2026-11-27).
--
-- La app nunca usa esa API para datos: la API habla con Postgres directo (pg) con el rol dueño de
-- las tablas, que NO está sujeto a RLS (no usamos FORCE ROW LEVEL SECURITY), y supabaseAdmin usa
-- service_role, que tiene BYPASSRLS. Por eso se prende RLS SIN POLÍTICAS: anon/authenticated
-- quedan sin acceso y la app sigue igual.
--
-- Filas existentes: no se tocan. Idempotente: solo prende RLS donde está apagado.
-- Tablas nuevas: tienen que prender RLS en su propia migración (lo verifica el CI).
-- ─────────────────────────────────────────────────────────
DO $$
DECLARE
  t RECORD;
BEGIN
  FOR t IN
    SELECT c.relname
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relkind IN ('r', 'p')
      AND NOT c.relrowsecurity
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t.relname);
  END LOOP;
END $$;

-- Advisor "function_search_path_mutable": sin search_path fijo, una función puede resolver nombres
-- contra objetos de otro schema según quién la llame. Fijamos public (donde viven las tablas que
-- usan) + pg_temp al final.
DO $$
BEGIN
  IF to_regprocedure('public.set_updated_at()') IS NOT NULL THEN
    ALTER FUNCTION public.set_updated_at() SET search_path = public, pg_temp;
  END IF;
  IF to_regprocedure('public.option_booked_pax(integer, date)') IS NOT NULL THEN
    ALTER FUNCTION public.option_booked_pax(integer, date) SET search_path = public, pg_temp;
  END IF;
END $$;
