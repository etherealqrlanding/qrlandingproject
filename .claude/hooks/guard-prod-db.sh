#!/bin/sh
# Wrapper del hook guard-prod-db.mjs.
# Por qué existe: Claude Code (sobre todo dentro de VS Code) no carga el PATH de nvm/Homebrew. Si
# `node` no se encuentra, el hook sale con 127, Claude Code lo toma como error NO bloqueante y el
# guard de producción queda apagado sin avisar. Acá buscamos node en los lugares habituales y, si no
# hay ninguno, fallamos cerrado para los comandos que parecen de DB.
input=$(cat)

find_node() {
  command -v node 2>/dev/null && return
  for n in /opt/homebrew/bin/node /usr/local/bin/node; do
    [ -x "$n" ] && { echo "$n"; return; }
  done
  # nvm: preferimos la versión de .node-version (22) y si no, la más nueva instalada.
  nvm_dir="${NVM_DIR:-$HOME/.nvm}/versions/node"
  if [ -d "$nvm_dir" ]; then
    n=$(ls -d "$nvm_dir"/v22.* 2>/dev/null | sort -V | tail -1)
    [ -z "$n" ] && n=$(ls -d "$nvm_dir"/v* 2>/dev/null | sort -V | tail -1)
    [ -n "$n" ] && [ -x "$n/bin/node" ] && { echo "$n/bin/node"; return; }
  fi
}

NODE=$(find_node)
if [ -n "$NODE" ]; then
  printf '%s' "$input" | "$NODE" "$(dirname "$0")/guard-prod-db.mjs"
  exit $?
fi

# Sin node: no podemos evaluar el caso fino, así que bloqueamos todo lo que huela a DB.
if printf '%s' "$input" | grep -Eq 'supabase\.(co|com)|\.env\.(develop|prod)|migrar\.sh|sembrar-develop\.sh|db:(migrate|seed|reset)|seed:|import:(houses|images)|admin:bootstrap|src/(migrate|seed)\.ts|src/scripts/|psql|pg_dump|pg_restore'; then
  echo "Bloqueado por .claude/hooks/guard-prod-db.sh: no encontré node para validar este comando de DB. Instalá Node 22 (nvm) o agregalo al PATH." >&2
  exit 2
fi
exit 0
