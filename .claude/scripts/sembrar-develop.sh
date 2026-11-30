#!/bin/sh
# Prepara la base de DEVELOP (Supabase develop): migrar y cargar el catálogo desde el repo.
# Es la única excepción a "nada de seeds contra bases remotas", y SOLO para develop.
#
# Uso:
#   sh .claude/scripts/sembrar-develop.sh estado     # migraciones pendientes en develop
#   sh .claude/scripts/sembrar-develop.sh migrar     # aplica todas las pendientes en develop
#   sh .claude/scripts/sembrar-develop.sh catalogo   # casas + tiers + menús + FAQ (idempotente)
#   sh .claude/scripts/sembrar-develop.sh imagenes   # fotos, logo y video desde la API pública de prod
#   sh .claude/scripts/sembrar-develop.sh admin --email x@y.com --password '…' --role super_admin
#       ↑ "admin" lo corre el DEV en su terminal: la contraseña nunca pasa por el chat.
#
# Lee api/.env.develop.local, que tiene que traer DATABASE_URL, SUPABASE_URL y
# SUPABASE_SERVICE_ROLE_KEY del proyecto de develop. Exporta esas variables para que pisen las de
# api/.env: si no, un script que sube a Storage o crea usuarios terminaría en el Supabase de
# api/.env, que puede ser el de prod. Nunca imprime los valores, solo el host.
set -eu

PROD_REF=bpymiyknouduzhqlheco   # proyecto Supabase de PRODUCCIÓN: este script se niega a tocarlo
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
F="$ROOT/api/.env.develop.local"
accion=${1:-}; [ $# -gt 0 ] && shift

case "$accion" in estado|migrar|catalogo|imagenes|admin) ;; *)
  echo "Uso: sh .claude/scripts/sembrar-develop.sh estado|migrar|catalogo|admin [args]" >&2; exit 2 ;;
esac
[ -f "$F" ] || { echo "Falta api/.env.develop.local (DATABASE_URL, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY de develop)." >&2; exit 1; }

valor() { sed -n "s/^$1=//p" "$F" | head -1 | sed -e 's/^["'\'']//' -e 's/["'\'']$//'; }
for k in DATABASE_URL SUPABASE_URL SUPABASE_SERVICE_ROLE_KEY; do
  v=$(valor "$k")
  [ -n "$v" ] || { echo "api/.env.develop.local no tiene $k." >&2; exit 1; }
  case "$v" in *"$PROD_REF"*)
    echo "✗ $k de api/.env.develop.local apunta al proyecto de PRODUCCIÓN ($PROD_REF). Abortado." >&2; exit 1 ;;
  esac
  export "$k=$v"
done
v=$(valor SUPABASE_ANON_KEY); [ -n "$v" ] && export "SUPABASE_ANON_KEY=$v"

# Node 22 (.node-version). Claude Code en VS Code no carga nvm y puede encontrar otro Node viejo
# en el PATH (supabase-js necesita >= 20): si hay un v22 de nvm, va primero.
n=$(ls -d "${NVM_DIR:-$HOME/.nvm}"/versions/node/v22.* 2>/dev/null | sort -V | tail -1 || true)
[ -n "$n" ] && PATH="$n/bin:$PATH"
command -v npm >/dev/null 2>&1 || { echo "No encontré npm (Node 22)." >&2; exit 1; }

echo "Develop: $(printf '%s' "$SUPABASE_URL" | sed -E 's#^https?://([^/]+).*#\1#')"
cd "$ROOT"
case "$accion" in
  estado)   npm --silent --workspace api run migrate -- --estado ;;
  migrar)   npm --silent --workspace api run migrate ;;
  catalogo)
    npm --silent --workspace api run import:houses
    npm --silent --workspace api run seed:menu-senor-tango
    npm --silent --workspace api run seed:menu-remaining
    npm --silent --workspace api run seed:faq ;;
  imagenes) npm --silent --workspace api run copy:prod-images ;;
  admin)    npm --silent --workspace api run admin:bootstrap -- "$@" ;;
esac
