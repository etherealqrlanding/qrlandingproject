#!/bin/sh
# Único camino permitido para correr migraciones contra las bases REMOTAS (Supabase develop y prod).
# Lo usa la skill /migrar-prod. El hook guard-prod-db bloquea cualquier otro comando que use estas URLs.
#
# Uso:
#   sh .claude/scripts/migrar.sh develop|prod estado
#   sh .claude/scripts/migrar.sh develop|prod aplicar 071_x.sql,072_y.sql
#
# Las URLs viven en api/.env.develop.local y api/.env.prod.local (gitignoreados por `.env.*.local`),
# con una sola línea DATABASE_URL=… cada uno. Este script nunca imprime la URL, solo el host.
#
# Reglas que hace cumplir:
#   - develop y prod tienen que ser bases distintas (si no, "probar en develop" sería tocar prod).
#   - a prod no se le aplica nada si develop tiene migraciones pendientes: develop va siempre adelante.
#   - "aplicar" exige la lista exacta confirmada por el dev; si lo pendiente no coincide, aborta.
set -eu

ROOT=$(cd "$(dirname "$0")/../.." && pwd)
target=${1:-}
accion=${2:-}
lista=${3:-}

uso() { echo "Uso: sh .claude/scripts/migrar.sh develop|prod estado | aplicar <a.sql,b.sql>" >&2; exit 2; }
case "$target" in develop|prod) ;; *) uso ;; esac
case "$accion" in
  estado) ;;
  aplicar) [ -n "$lista" ] || { echo "Falta la lista de migraciones confirmadas." >&2; uso; } ;;
  *) uso ;;
esac

# node/npm: Claude Code en VS Code no carga nvm.
n=$(ls -d "${NVM_DIR:-$HOME/.nvm}"/versions/node/v22.* 2>/dev/null | sort -V | tail -1 || true)
[ -n "$n" ] && PATH="$n/bin:$PATH"
command -v npm >/dev/null 2>&1 || PATH="$PATH:/usr/local/bin"
command -v npm >/dev/null 2>&1 || { echo "No encontré npm (Node 22)." >&2; exit 1; }

leer_url() {
  f="$ROOT/api/.env.$1.local"
  [ -f "$f" ] || { echo "No existe api/.env.$1.local (una línea DATABASE_URL=… de la base de $1)." >&2; exit 1; }
  sed -n 's/^DATABASE_URL=//p' "$f" | head -1 | sed -e 's/^["'\'']//' -e 's/["'\'']$//'
}
host_de() { printf '%s' "$1" | sed -E 's#^[a-z]+://([^@/]*@)?([^:/?]+).*#\2#'; }
usuario_de() { printf '%s' "$1" | sed -E 's#^[a-z]+://([^:@/]*).*#\1#'; }

URL_DEV=$(leer_url develop)
URL_PROD=$(leer_url prod)
[ -n "$URL_DEV" ] && [ -n "$URL_PROD" ] || { echo "Algún archivo no tiene DATABASE_URL." >&2; exit 1; }
case "$URL_DEV" in *bpymiyknouduzhqlheco*)
  echo "✗ api/.env.develop.local apunta al proyecto de PRODUCCIÓN (bpymiyknouduzhqlheco)." >&2; exit 1 ;;
esac
# En Supabase el pooler comparte host entre proyectos: el proyecto se distingue por el usuario (postgres.<ref>).
if [ "$(host_de "$URL_DEV")|$(usuario_de "$URL_DEV")" = "$(host_de "$URL_PROD")|$(usuario_de "$URL_PROD")" ]; then
  echo "✗ api/.env.develop.local y api/.env.prod.local apuntan a la MISMA base. Corregilo antes de seguir." >&2
  exit 1
fi

migrar() { # $1 = url, resto = flags del migrador
  url=$1; shift
  # dotenv no pisa variables ya definidas: DATABASE_URL de acá gana sobre la de api/.env (local).
  (cd "$ROOT" && DATABASE_URL="$url" npm --silent --workspace api run migrate -- "$@")
}

if [ "$target" = prod ]; then
  URL=$URL_PROD
  if [ "$accion" = aplicar ]; then
    echo "Chequeando que develop esté al día antes de tocar prod…"
    estado_dev=$(migrar "$URL_DEV" --estado)
    printf '%s\n' "$estado_dev"
    printf '%s' "$estado_dev" | grep -q 'Pendientes (0)' || {
      echo "✗ develop tiene migraciones pendientes. Aplicalas primero en develop y probá ahí." >&2
      exit 1
    }
  fi
else
  URL=$URL_DEV
fi

echo "== $target: $accion"
if [ "$accion" = estado ]; then
  migrar "$URL" --estado
else
  migrar "$URL" "--esperadas=$lista"
fi
