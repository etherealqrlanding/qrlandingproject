// ¿Qué falta para trabajar en esta compu? Lo usa la skill /arrancar.
//
//   node .claude/scripts/diagnostico-dev.mjs [--sin-mcp]
//
// Solo lee. De los archivos .env informa NOMBRES de variables y el host de la base: nunca valores.
// Sale con 1 si falta algo imprescindible para correr la app.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const raiz = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const CONFIGURAR = 'node .claude/scripts/configurar-dev.mjs <ruta/tangoqr-variables.env>';
let faltan = 0;

const bien = (m) => console.log(`✓ ${m}`);
const mal = (m, arreglo) => { faltan++; console.log(`✗ ${m}\n    → ${arreglo}`); };
const aviso = (m, arreglo) => console.log(`⚠️  ${m}\n    → ${arreglo}`);

function leerEnv(relativo) {
  const ruta = join(raiz, relativo);
  if (!existsSync(ruta)) return null;
  const out = new Map();
  for (const linea of readFileSync(ruta, 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Z][A-Z0-9_]*)\s*=\s*(.*?)\s*$/.exec(linea);
    if (m && m[2]) out.set(m[1], m[2].replace(/^(["'])(.*)\1$/, '$2'));
  }
  return out;
}
const responde = (url) => fetch(url, { signal: AbortSignal.timeout(2500) }).then(() => true, () => false);
const esLocal = (url) => { try { return ['localhost', '127.0.0.1'].includes(new URL(url).hostname); } catch { return false; } };

console.log('── Programas ──');
if (process.versions.node.startsWith('22.')) bien(`Node ${process.versions.node}`);
else mal(`Node ${process.versions.node}: el proyecto usa la 22`, 'instalá la 22 (con nvm: nvm install 22 && nvm use 22)');
if (existsSync(join(raiz, 'node_modules', 'pg'))) bien('Dependencias instaladas');
else mal('Faltan las dependencias', 'npm install');

console.log('── Variables ──');
const api = leerEnv('api/.env');
const web = leerEnv('apps/web/.env');
const revisar = (env, nombre, claves) => {
  if (!env) return mal(`${nombre} no existe`, CONFIGURAR);
  const sin = claves.filter((k) => !env.has(k));
  return sin.length ? mal(`${nombre}: faltan ${sin.join(', ')}`, CONFIGURAR) : bien(`${nombre}: variables para arrancar`);
};
revisar(api, 'api/.env', ['DATABASE_URL', 'COOKIE_SECRET', 'MP_ACCESS_TOKEN', 'SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY']);
revisar(web, 'apps/web/.env', ['VITE_API_URL', 'VITE_SUPABASE_URL', 'VITE_SUPABASE_ANON_KEY']);
if (api) {
  const asistente = ['ANTHROPIC_API_KEY', 'ASSISTANT_AGENT_ID', 'ASSISTANT_ENVIRONMENT_ID', 'ASSISTANT_GITHUB_TOKEN'].filter((k) => !api.has(k));
  const trello = ['TRELLO_API_KEY', 'TRELLO_TOKEN', 'TRELLO_LIST_ID'].filter((k) => !api.has(k));
  if (!asistente.length) bien('Asistente del panel configurado'); else aviso(`Asistente sin configurar (${asistente.join(', ')})`, CONFIGURAR);
  if (!trello.length) bien('Botón de Trello configurado'); else aviso(`Trello sin configurar (${trello.join(', ')})`, CONFIGURAR);
  if (api.get('MP_ACCESS_TOKEN')?.includes('pendiente')) aviso('Sin token de pagos de prueba: no se puede probar el pago con tarjeta', 'pedí el MP_ACCESS_TOKEN de TEST y cargalo en api/.env');
}

// La API valida sus variables al arrancar: se comprueba igual, sin levantarla. El error nombra la
// variable y la regla que incumple, nunca su valor.
// Se llama al cli.mjs de tsx con este mismo node: en Windows `.bin/tsx` es un .cmd que spawnSync no
// ejecuta sin shell, y el chequeo daba "rechaza la configuración" aunque estuviera bien.
const tsx = join(raiz, 'node_modules', 'tsx', 'dist', 'cli.mjs');
if (api && existsSync(tsx)) {
  const r = spawnSync(process.execPath, [tsx, '-e', "import('./src/config.ts')"], { cwd: join(raiz, 'api'), encoding: 'utf8', timeout: 60_000 });
  if (r.status === 0) bien('La API acepta la configuración');
  else {
    const detalle = `${r.stdout}${r.stderr}`.split('\n').filter((l) => /Invalid environment|^\s*[A-Z_]+:/.test(l)).join(' ').slice(0, 300);
    mal(`La API rechaza la configuración: ${detalle || 'revisá api/.env'}`, 'corregí esas variables en api/.env (comentá las de servicios que no uses)');
  }
}

console.log('── Base de datos ──');
const url = api?.get('DATABASE_URL');
if (url && !esLocal(url)) {
  mal('DATABASE_URL de api/.env NO es local', 'en la compu solo se usa la base local: nunca develop ni producción');
} else if (url && existsSync(join(raiz, 'node_modules', 'pg'))) {
  // import() necesita una URL file:// (en Windows una ruta "c:\..." no sirve).
  const { default: pg } = await import(pathToFileURL(join(raiz, 'node_modules', 'pg', 'lib', 'index.js')).href);
  const c = new pg.Client({ connectionString: url, connectionTimeoutMillis: 3000 });
  try {
    await c.connect();
    const uno = async (sql) => (await c.query(sql).catch(() => ({ rows: [{ n: null }] }))).rows[0].n;
    bien(`Base local conectada (${new URL(url).host})`);
    if ((await uno(`SELECT to_regclass('auth.users')::text AS n`)) === null) {
      mal('Falta el esquema auth mínimo', 'corré docker/initdb/00_supabase_auth_stub.sql en la base local (con Docker se crea solo)');
    }
    const archivos = readdirSync(join(raiz, 'api', 'migrations')).filter((f) => f.endsWith('.sql'));
    const hechas = new Set((await c.query('SELECT filename FROM schema_migrations').catch(() => ({ rows: [] }))).rows.map((r) => r.filename));
    const pendientes = archivos.filter((f) => !hechas.has(f));
    if (pendientes.length) mal(`${pendientes.length} migración(es) sin aplicar`, 'npm run db:migrate');
    else {
      bien('Migraciones al día');
      if (!(await uno('SELECT COUNT(*)::int AS n FROM products'))) aviso('El catálogo está vacío', 'npm run db:seed');
      else bien('Catálogo con datos');
      if (!(await uno('SELECT COUNT(*)::int AS n FROM admin_users'))) mal('No hay ningún usuario admin', 'levantá npm run dev:auth y corré npm run admin:bootstrap -- --email … --password …');
      else bien('Hay un usuario admin');
    }
  } catch (e) {
    mal(`No pude conectar a la base local (${e.code ?? e.message})`, 'npm run db:up (necesita Docker abierto)');
  } finally {
    await c.end().catch(() => {});
  }
}

console.log('── Servicios (tienen que estar corriendo para usar la app) ──');
const auth = api?.get('SUPABASE_URL');
if (auth && esLocal(auth)) {
  if (await responde(`${auth}/auth/v1/admin/users`)) bien('Inicio de sesión local corriendo');
  else aviso('Inicio de sesión local apagado', 'npm run dev:auth');
}
const puerto = api?.get('PORT') ?? '4000';
if (await responde(`http://localhost:${puerto}/health`)) bien(`API corriendo (puerto ${puerto})`);
else aviso('API apagada', 'npm run dev:api');
const origen = api?.get('WEB_ORIGIN') ?? 'http://localhost:5173';
if (await responde(origen)) bien(`Web corriendo (${origen})`);
else aviso('Web apagada', 'npm run dev:web');

if (!process.argv.includes('--sin-mcp')) {
  console.log('── Conexiones de Claude Code ──');
  const candidatos = [process.env.CLAUDE_BIN, 'claude'];
  for (const editor of ['.vscode', '.cursor']) {
    const dir = join(homedir(), editor, 'extensions');
    if (!existsSync(dir)) continue;
    candidatos.push(...readdirSync(dir).filter((d) => d.startsWith('anthropic.claude-code-'))
      .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
      .map((d) => join(dir, d, 'resources', 'native-binary', 'claude')));
  }
  const claude = candidatos.filter(Boolean).find((c) => spawnSync(c, ['--version'], { stdio: 'ignore' }).status === 0);
  if (!claude) aviso('No encontré el ejecutable de Claude Code', 'revisá las conexiones con /mcp');
  else {
    // Solo el nombre y el estado de cada conexión: nunca direcciones con parámetros ni encabezados.
    const lista = spawnSync(claude, ['mcp', 'list'], { cwd: raiz, encoding: 'utf8', timeout: 90_000 }).stdout ?? '';
    for (const nombre of ['github', 'trello', 'supabase', 'render']) {
      const linea = lista.split('\n').find((l) => l.startsWith(`${nombre}: `) || (nombre === 'render' && l.startsWith('plugin:render:render') && l.includes('Connected')));
      if (linea?.includes('Connected') && !linea.includes('Failed')) bien(`${nombre} conectado`);
      else if (!linea) aviso(`${nombre} sin configurar`, nombre === 'github' ? CONFIGURAR : 'viene en .mcp.json: recargá Claude Code y aprobalo');
      else if (linea.includes('Pending')) aviso(`${nombre} sin aprobar`, 'aprobá la conexión al abrir Claude Code en esta carpeta');
      else if (linea.includes('authentication')) aviso(`${nombre} sin autorizar`, 'escribí /mcp y tocá Authenticate');
      else aviso(`${nombre} no conecta`, nombre === 'github' ? `${CONFIGURAR} --actualizar` : 'escribí /mcp y revisalo');
    }
  }
}

console.log(faltan ? `\nFaltan ${faltan} cosa(s) imprescindible(s).` : '\nLo imprescindible está listo.');
process.exit(faltan ? 1 : 0);
