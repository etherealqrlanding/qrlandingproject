-- Simula lo mínimo de Supabase Auth que necesitan las migraciones, SOLO para bases locales y CI.
-- En Supabase (develop y prod) el esquema `auth` ya existe y este archivo no se usa.
--
-- Por qué: 004_seller_auth.sql hace `REFERENCES auth.users(id)`. En un Postgres pelado esa tabla no
-- existe, así que una base nueva (npm run db:reset, CI) fallaba en la 004.
-- Lo corre Docker al crear el volumen (docker-entrypoint-initdb.d) y el workflow de checks.
CREATE SCHEMA IF NOT EXISTS auth;
CREATE TABLE IF NOT EXISTS auth.users (
  id UUID PRIMARY KEY
);
