// Deja lista la compu de un dev. La skill /arrancar lo usa; también se puede correr a mano.
//
//   node .claude/scripts/configurar-dev.mjs [ruta/tangoqr-variables.env] [--actualizar] [--solo-claude]
//
// Sin ruta, busca `tangoqr-variables.env` en el Escritorio y en Descargas.
// - Crea api/.env y apps/web/.env para correr TODO en local (base local e inicio de sesión simulado).
// - Con el archivo de variables compartido (que NO va en el repo): conecta el MCP de GitHub (en la
//   configuración personal de Claude Code) y carga las claves del asistente, Trello y pagos de prueba.
// - Nunca pisa un valor existente, salvo con --actualizar (cambiaron las claves): reemplaza solo las
//   que vienen en el archivo.
// Nunca imprime valores, solo nombres.
import { existsSync, readFileSync, writeFileSync, copyFileSync, readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const TOKEN_GITHUB = 'GITHUB_MCP_TOKEN';
// Claves compartidas que van a api/.env. Ojo: ANTHROPIC_API_KEY va SOLO ahí; en la configuración de
// Claude Code haría que las sesiones se facturen contra esa clave.
const COMPARTIDAS = [
  'ANTHROPIC_API_KEY', 'ASSISTANT_AGENT_ID', 'ASSISTANT_ENVIRONMENT_ID', 'ASSISTANT_GITHUB_TOKEN',
  'TRELLO_API_KEY', 'TRELLO_TOKEN', 'TRELLO_LIST_ID',
];
const OPCIONALES = ['MP_ACCESS_TOKEN'];

// Valores para correr en local: no son secretos ni sirven fuera de la compu.
const LOCAL_API = {
  DATABASE_URL: 'postgresql://tangoqr:tangoqr@localhost:5432/tangoqr',
  COOKIE_SECRET: randomBytes(24).toString('hex'),
  SUPABASE_URL: 'http://localhost:54321',
  SUPABASE_SERVICE_ROLE_KEY: 'local-mock-service-role-key',
  MP_ACCESS_TOKEN: 'TEST-pendiente-de-completar',
  TEST_EMAIL_DRY_RUN: 'true',
};
const LOCAL_WEB = {
  VITE_API_URL: 'http://localhost:4000',
  VITE_SUPABASE_URL: 'http://localhost:54321',
  VITE_SUPABASE_ANON_KEY: 'local-mock-anon-key',
};

const args = process.argv.slice(2);
const soloClaude = args.includes('--solo-claude');
const actualizar = args.includes('--actualizar');
/** El archivo de claves donde se le pide a la persona que lo guarde. */
function buscarArchivo() {
  return ['Desktop', 'Escritorio', 'Downloads', 'Descargas']
    .map((carpeta) => join(homedir(), carpeta, 'tangoqr-variables.env'))
    .find((ruta) => existsSync(ruta));
}
const archivo = args.find((a) => !a.startsWith('--')) ?? buscarArchivo();
const raiz = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

function salir(mensaje) {
  console.error(mensaje);
  process.exit(1);
}

const variables = new Map();
if (archivo) {
  console.log(`Archivo de claves: ${archivo}`);
  if (!existsSync(archivo)) salir(`No encontré el archivo: ${archivo}`);
  if (resolve(archivo).startsWith(raiz + '/')) salir('El archivo de variables está DENTRO del repo. Movelo afuera para que no se suba por error.');
  for (const linea of readFileSync(archivo, 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Z][A-Z0-9_]*)\s*=\s*(.*?)\s*$/.exec(linea);
    if (m && m[2]) variables.set(m[1], m[2].replace(/^(["'])(.*)\1$/, '$2'));
  }
}

// ── Claude Code: MCP de GitHub ──
/** El ejecutable de Claude Code: en el PATH o el que trae la extensión de VS Code / Cursor. */
function buscarClaude() {
  const candidatos = [process.env.CLAUDE_BIN, 'claude'];
  for (const editor of ['.vscode', '.cursor']) {
    const dir = join(homedir(), editor, 'extensions');
    if (!existsSync(dir)) continue;
    const ext = readdirSync(dir).filter((d) => d.startsWith('anthropic.claude-code-'))
      .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
    candidatos.push(...ext.map((d) => join(dir, d, 'resources', 'native-binary', 'claude')));
  }
  return candidatos.filter(Boolean).find((c) => spawnSync(c, ['--version'], { stdio: 'ignore' }).status === 0);
}

const token = variables.get(TOKEN_GITHUB);
if (token) {
  const claude = buscarClaude();
  const correr = (...a) => spawnSync(claude, a, { cwd: raiz, encoding: 'utf8' });
  if (!claude) {
    console.log('⚠️  No encontré Claude Code: instalalo y volvé a correr este comando para conectar GitHub.');
  } else if (!actualizar && correr('mcp', 'get', 'github').status === 0) {
    console.log('MCP de GitHub: ya estaba configurado, no lo cambio.');
  } else {
    if (actualizar) correr('mcp', 'remove', 'github', '--scope', 'local');
    const r = correr('mcp', 'add', '--transport', 'http', '--scope', 'local', 'github', 'https://api.githubcopilot.com/mcp/',
      '--header', `Authorization: Bearer ${token}`);
    // La salida puede repetir el encabezado: nunca se muestra sin ocultar el token.
    if (r.status !== 0) salir(`No pude conectar el MCP de GitHub: ${`${r.stderr}${r.stdout}`.replaceAll(token, '<oculto>').slice(0, 300)}`);
    console.log('MCP de GitHub: conectado para este proyecto.');
  }
}

// ── App local ──
/** Agrega lo que falte; con `reemplazar`, además actualiza esas claves. Devuelve los nombres tocados. */
function completar(relativo, valores, reemplazar = new Set()) {
  const ruta = join(raiz, relativo);
  let texto = readFileSync(ruta, 'utf8');
  const agregadas = [];
  const actualizadas = [];
  const pendientes = [];
  for (const [k, v] of Object.entries(valores)) {
    // Una variable "ya está" solo si tiene valor y no está comentada.
    const linea = new RegExp(`^[ \\t]*${k}[ \\t]*=[ \\t]*\\S.*$`, 'gm');
    if (!linea.test(texto)) { pendientes.push(`${k}=${v}`); agregadas.push(k); continue; }
    if (!reemplazar.has(k)) continue;
    const nuevo = texto.replace(linea, () => `${k}=${v}`);
    if (nuevo !== texto) { texto = nuevo; actualizadas.push(k); }
  }
  if (pendientes.length) texto = `${texto.replace(/\n*$/, '\n')}\n# Agregadas por configurar-dev.mjs\n${pendientes.join('\n')}\n`;
  if (agregadas.length || actualizadas.length) writeFileSync(ruta, texto);
  console.log(`${relativo}: agregadas ${agregadas.join(', ') || 'ninguna'}${actualizadas.length ? ` · actualizadas ${actualizadas.join(', ')}` : ''}`);
}

/** Crea el archivo a partir del ejemplo. En uno recién creado, los valores locales reemplazan a los de muestra. */
function preparar(relativo) {
  const ruta = join(raiz, relativo);
  if (existsSync(ruta)) return false;
  copyFileSync(`${ruta}.example`, ruta);
  console.log(`${relativo} no existía: lo creé a partir de ${relativo}.example.`);
  return true;
}

if (!soloClaude) {
  const compartidas = Object.fromEntries([...COMPARTIDAS, ...OPCIONALES].filter((k) => variables.has(k)).map((k) => [k, variables.get(k)]));
  const apiNuevo = preparar('api/.env');
  const reemplazar = new Set([
    ...(actualizar ? Object.keys(compartidas) : []),
    ...(apiNuevo ? [...Object.keys(LOCAL_API), ...Object.keys(compartidas)] : []),
  ]);
  // Primero las compartidas: si el archivo trae las de pagos de prueba, ganan sobre el valor de relleno.
  completar('api/.env', { ...LOCAL_API, ...compartidas }, reemplazar);
  const webNuevo = preparar('apps/web/.env');
  completar('apps/web/.env', LOCAL_WEB, new Set(webNuevo ? Object.keys(LOCAL_WEB) : []));
}

if (archivo) {
  const faltan = [TOKEN_GITHUB, ...(soloClaude ? [] : COMPARTIDAS)].filter((k) => !variables.has(k));
  if (faltan.length) console.log(`⚠️  El archivo no trae: ${faltan.join(', ')}`);
} else {
  console.log('No encontré tangoqr-variables.env en el Escritorio ni en Descargas: la app queda para correr en local, sin GitHub, asistente ni Trello.');
}
console.log('Listo. Para ver qué falta: node .claude/scripts/diagnostico-dev.mjs');
