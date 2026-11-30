---
name: nueva-migracion
description: Crear una migración SQL nueva en api/migrations (numeración, idempotencia, comentario de negocio, aplicarla en local y actualizar repos/tipos). Usar siempre que haya que cambiar el esquema de la base: columnas, tablas, índices, constraints, enums o backfills.
---

# Nueva migración SQL

Las migraciones son archivos `api/migrations/NNN_nombre.sql`. `api/src/migrate.ts` las aplica en
**orden alfabético**, cada una en su propia transacción, y las registra en `schema_migrations`
por nombre de archivo.

## Pasos

1. **Número.** Usá el siguiente al más alto: `ls api/migrations | sort | tail -3`. Tiene 3 dígitos
   y no se repite (ya pasó una vez con el `067` y no hay que repetirlo). Si trabajás en una rama
   larga, antes de mergear revisá que `develop` no haya usado el mismo número.
2. **Nombre** en `snake_case` y en inglés, como los anteriores. Por ejemplo:
   `071_order_refund_reason.sql`.
3. **Encabezado** con el bloque de comentario `-- ───`, como las demás. Explicá **por qué** se hace
   el cambio desde el lado del negocio y qué pasa con las filas existentes (ver `070_card_provider.sql`
   o `064_commission_exchange_rate.sql`).
4. **Idempotente siempre:**
   - `ADD COLUMN IF NOT EXISTS`, `CREATE TABLE IF NOT EXISTS`, `CREATE INDEX IF NOT EXISTS`.
   - Para triggers: `DROP TRIGGER IF EXISTS` antes de crearlos.
   - Para enums: `ALTER TYPE … ADD VALUE IF NOT EXISTS`. El valor nuevo **no** se puede usar en la
     misma migración porque corre dentro de una transacción. Si hace falta usarlo, va en otra
     migración.
   - Los backfills con `UPDATE … WHERE columna IS NULL`, para poder correrlos dos veces.
4b. **Toda tabla nueva en `public` lleva `ALTER TABLE … ENABLE ROW LEVEL SECURITY;`, sin
   políticas.** En Supabase, una tabla sin RLS queda expuesta por la API REST a la clave `anon`, que
   viaja en el front. La API no se ve afectada porque es dueña de las tablas. El CI falla si
   alguna queda sin RLS (ver `071_enable_rls_public.sql`). Si una función nueva es `SECURITY
   DEFINER` o la usa un trigger, fijale `SET search_path = public, pg_temp`.
5. **Nunca editar una migración ya commiteada.** Puede estar aplicada en prod. Para corregirla se
   escribe una migración nueva.
6. **Columnas congeladas** (`*_snapshot`, `*_used`, `net_settled_at`, `paid_to_seller_at`): **no**
   se hacen backfills que cambien valores históricos de comisión, neto o tipo de cambio. Si el
   cambio lo exige, frená y pedile aprobación explícita al dev, explicándole qué órdenes cambian.
7. **Valores inventados:** si el backfill pone placeholders, decilo en MAYÚSCULAS en el comentario.
   Ese fue el caso de `067_backfill_child_price_placeholder`.
8. **Aplicar en local** (el hook bloquea si `api/.env` apunta a Supabase):
   ```bash
   npm run db:up && npm run db:migrate
   ```
   Para validar idempotencia, corré el SQL una segunda vez a mano contra el Postgres local:
   `docker compose exec -T postgres psql -U tangoqr -d tangoqr < api/migrations/NNN_….sql`.
9. **Propagar el cambio al código:**
   - repos (`api/src/repos/*`): SELECT, INSERT y tipos de fila.
   - `api/src/types.ts` y los clientes del front (`apps/web/src/lib/*Api.ts`).
   - Si se agrega un valor a un `CHECK` o enum, buscá con `grep -rn "'valor_viejo'" api/src
     apps/web/src` todos los lugares que filtran por ese campo.
10. **Verificar:** typecheck de API y web, y tests (de a uno, ver `CLAUDE.md`).
11. Si cambia una regla de negocio, actualizá `.claude/contexto/negocio.md` en el mismo cambio.

## Cierre

Reportá:
- el nombre del archivo
- qué hace con las filas existentes
- si la corriste dos veces sin error
- qué archivos de código tocaste
