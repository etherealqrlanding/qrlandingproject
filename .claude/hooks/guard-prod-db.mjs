#!/usr/bin/env node
// Hook PreToolUse (Bash): bloquea comandos que podrían escribir en la base de PRODUCCIÓN (Supabase).
// Regla dura del proyecto: migraciones, seeds, imports y psql van solo contra el Postgres local.
// Sale con 2 para bloquear; el mensaje de stderr le llega al agente. Nunca imprime secretos.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const PROD_HOST = /supabase\.(co|com)\b/i;
// Comandos que tocan la DB: scripts de npm del repo, tsx directo sobre migrate/seed/scripts, clientes pg.
const DB_COMMAND = /(db:migrate|db:seed|admin:bootstrap|import:(houses|images)|seed:|send:test-emails|nautt:discover|run (migrate|seed)\b|\b(tsx|node)\s+(\S+\s+)*\S*(src\/(migrate|seed)\.ts|src\/scripts\/|dist\/(migrate|seed)\.js)|\bpsql\b|\bpg_dump\b|\bpg_restore\b)/;

let input;
try {
  input = JSON.parse(readFileSync(0, 'utf8'));
} catch {
  process.exit(0);
}
const cmd = String(input?.tool_input?.command ?? '');
const root = process.env.CLAUDE_PROJECT_DIR || input?.cwd || process.cwd();
const cwd = String(input?.cwd ?? root);

function block(reason) {
  process.stderr.write(
    `Bloqueado por .claude/hooks/guard-prod-db.mjs: ${reason}\n` +
    'Regla del proyecto: nunca tocar la DB de producción. Usá el Postgres local (npm run db:up) ' +
    'y corré los scripts desde el workspace api (npm --workspace api run … o npm run db:*).\n',
  );
  process.exit(2);
}

function envPointsToProd(file) {
  try {
    const line = readFileSync(file, 'utf8').split('\n').find((l) => l.startsWith('DATABASE_URL='));
    return Boolean(line && PROD_HOST.test(line));
  } catch {
    return false;
  }
}

// 1) Host de Supabase escrito literal en el comando (psql "postgres://…supabase.com…", DATABASE_URL=… inline).
if (PROD_HOST.test(cmd) && /(postgres(ql)?:\/\/|DATABASE_URL|psql|pg_dump|pg_restore)/.test(cmd)) {
  block('el comando apunta a un host de Supabase.');
}

// 1b) Las URLs de las bases remotas (api/.env.develop.local / .env.prod.local) solo las puede usar
// .claude/scripts/migrar.sh (skill /migrar-prod), que exige develop primero y la lista confirmada.
// Cualquier otro comando que las nombre (cat, source, DATABASE_URL=$(…) npm …) se bloquea.
const MIGRAR = /^\s*sh\s+(\S*\/)?\.claude\/scripts\/migrar\.sh\s+(develop|prod)\s+(estado|aplicar\s+[\w.,-]+)\s*$/;
if (/\.env\.(develop|prod)\b/.test(cmd) && !MIGRAR.test(cmd)) {
  block('las URLs de develop/prod solo se usan vía .claude/scripts/migrar.sh (skill /migrar-prod).');
}
// sembrar-develop.sh: solo develop (el script se niega si ve el proyecto de prod). "admin" lleva
// contraseña: el agente lo usa solo con la que el dev le dio explícitamente (autorizado por Agus,
// 2026-11-27). Se corre solo, sin encadenar ni sustituciones de shell.
const SEMBRAR = /^\s*sh\s+(\S*\/)?\.claude\/scripts\/sembrar-develop\.sh\s+(estado|migrar|catalogo|imagenes|admin(\s+--[\w-]+\s+('[^']*'|[^\s;&|`$()<>'"]+))+)\s*$/;
if (/sembrar-develop\.sh/.test(cmd) && !SEMBRAR.test(cmd)) {
  block('sembrar-develop.sh se corre solo: sh .claude/scripts/sembrar-develop.sh estado|migrar|catalogo|admin --email … --password … --role …');
}
if (/migrar\.sh/.test(cmd) && !MIGRAR.test(cmd)) {
  block('migrar.sh se corre solo, sin encadenar otros comandos: sh .claude/scripts/migrar.sh develop|prod estado|aplicar <lista>.');
}

if (!DB_COMMAND.test(cmd)) process.exit(0);

// 2) Script de DB con api/.env apuntando a Supabase: cualquier camino termina en prod.
if (envPointsToProd(join(root, 'api', '.env'))) {
  block('api/.env tiene DATABASE_URL de Supabase. Apuntalo a localhost antes de correr scripts de DB.');
}

// 3) Script de DB lanzado fuera del workspace api (dotenv lee el .env del cwd) con el .env de la raíz en Supabase.
const viaWorkspace = /(npm( -{1,2}[\w-]+)* (--workspace|-w)[ =]api\b|npm run (db:|admin:bootstrap)|cd [^;&|]*\bapi\b)/.test(cmd) || /\/api\/?$/.test(cwd);
if (!viaWorkspace && envPointsToProd(join(cwd, '.env'))) {
  block('el .env de este directorio apunta a Supabase y el script no corre desde el workspace api.');
}

process.exit(0);
