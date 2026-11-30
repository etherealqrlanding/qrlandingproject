#!/usr/bin/env node
// Índice de solidez de Tango QR: un número de 0 a 100 para ver, prueba tras prueba, si la
// aplicación está más firme. Uso: `npm run solidez` (desde la raíz, con Node 22).
//   --sin-guardar    no agrega la medición al historial
//   --sin-escenarios no corre los escenarios contra la base local (cuentan 0)
// Sale con 1 si un check o un escenario falló (compuerta de /subir).
//
// Seis dimensiones, todas medidas (nada se estima a ojo):
//   Checks verdes          15  typecheck y tests de API y web
//   Cobertura crítica      15  líneas y ramas de los módulos de lógica de negocio
//   Áreas con prueba       20  áreas críticas con una prueba automática que pasa (areas.json)
//   Escenarios             15  escenarios de integración contra la base LOCAL que pasan
//   Riesgos cerrados       25  peso de riesgos cerrados / total conocido (riesgos.json)
//   Seguridad e higiene    10  npm audit, secretos versionados y CI con chequeo de RLS
//
// Corre todo de a uno: en máquinas de 8 GB el build + tsc + tests en paralelo matan el proceso.
import { execSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { dirname, join, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIR = join(ROOT, 'scripts', 'solidez');
const args = new Set(process.argv.slice(2));
const env = { ...process.env, PATH: `${dirname(process.execPath)}:${process.env.PATH}`, FORCE_COLOR: '0' };

function run(cmd, cwd = ROOT, timeout = 600_000) {
  try {
    const out = execSync(cmd, { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout, maxBuffer: 64 * 1024 * 1024 });
    return { ok: true, out };
  } catch (e) {
    return { ok: false, out: `${e.stdout ?? ''}\n${e.stderr ?? ''}` };
  }
}
const paso = (t) => process.stdout.write(`  · ${t}… `);
const listo = (ok, extra = '') => console.log(`${ok ? '✓' : '✗'}${extra ? ` ${extra}` : ''}`);
const round1 = (n) => Math.round(n * 10) / 10;

console.log('\nÍndice de solidez — midiendo (de a un paso)\n');

// ── 1. Checks ──────────────────────────────────────────────────────────────
paso('typecheck API'); const tscApi = run('npx tsc -p tsconfig.json --noEmit', join(ROOT, 'api')); listo(tscApi.ok);
paso('typecheck web'); const tscWeb = run('npx tsc -b --noEmit', join(ROOT, 'apps/web')); listo(tscWeb.ok);

function tests(cwd) {
  const r = run('npx tsx --test --experimental-test-coverage tests/*.test.ts', cwd);
  const pass = Number(r.out.match(/^# pass (\d+)/m)?.[1] ?? 0);
  const fail = Number(r.out.match(/^# fail (\d+)/m)?.[1] ?? 0);
  const cov = new Map();
  const report = r.out.split('# start of coverage report')[1]?.split('# end of coverage report')[0] ?? '';
  for (const line of report.split('\n')) {
    const m = line.match(/^#\s+([\w.-]+\.tsx?)\s+\|\s+([\d.]+)\s+\|\s+([\d.]+)\s+\|/);
    if (m && !m[1].endsWith('.test.ts')) cov.set(m[1], { line: Number(m[2]), branch: Number(m[3]) });
  }
  return { ok: r.ok && fail === 0 && pass > 0, pass, fail, cov };
}
paso('tests API'); const tApi = tests(join(ROOT, 'api')); listo(tApi.ok, `${tApi.pass} ok, ${tApi.fail} fallas`);
paso('tests web'); const tWeb = tests(join(ROOT, 'apps/web')); listo(tWeb.ok, `${tWeb.pass} ok, ${tWeb.fail} fallas`);

const checks = [tscApi.ok, tscWeb.ok, tApi.ok, tWeb.ok];
const ptsChecks = 15 * checks.filter(Boolean).length / checks.length;

// ── 2. Cobertura de la lógica crítica ──────────────────────────────────────
// Lista fija: un módulo crítico que ningún test carga cuenta 0 (la cobertura de Node solo
// reporta lo que se cargó, y así no se infla el número dejando afuera lo que no se prueba).
const CRITICOS = [
  'paymentTransitionLogic.ts', 'paywayLogic.ts', 'paymentMethodsLogic.ts', 'refundLogic.ts', 'orderIncrease.ts', 'orderReduction.ts', 'orderCommission.ts',
  'bookingWindowLogic.ts', 'operatingDayLogic.ts', 'emailRetry.ts', 'emailContactsLogic.ts', 'migrateLogic.ts',
  'bookingTotalsLogic.ts', 'commissionRule.ts', 'exchangeRateLogic.ts', 'webhookSignature.ts',
  'assistantLogic.ts',
  'stuckSession.ts',
  'outputGuard.ts',
  'dataQuery.ts',
  'ticket.ts',
  'trelloClient.ts',
  'trelloBoard.ts',
  'checkoutReturnLogic.ts',
];
const cov = new Map([...tApi.cov, ...tWeb.cov]);
const covRows = CRITICOS.map((f) => {
  const c = cov.get(f);
  return { f, line: c?.line ?? 0, branch: c?.branch ?? 0 };
});
const covAvg = covRows.reduce((s, r) => s + (r.line + r.branch) / 2, 0) / covRows.length;
const ptsCov = 15 * covAvg / 100;

// ── 3. Escenarios contra la base local ─────────────────────────────────────
const escDir = join(ROOT, 'api', 'scripts', 'escenarios');
const escenarios = existsSync(escDir) ? readdirSync(escDir).filter((f) => f.endsWith('.mts')).sort() : [];
const escRes = new Map();
let escOk = 0, escTotal = 0, sinBase = false;
for (const f of escenarios) {
  const name = basename(f, '.mts');
  if (args.has('--sin-escenarios')) { escRes.set(name, { ok: false, nota: 'no se corrió' }); continue; }
  paso(`escenario ${name}`);
  const r = run(`npx tsx scripts/escenarios/${f}`, join(ROOT, 'api'), 180_000);
  const m = r.out.match(/(\d+) OK, (\d+) fallas/);
  if (!m) {
    if (/solo local|ECONNREFUSED|connect/i.test(r.out)) sinBase = true;
    escRes.set(name, { ok: false, nota: sinBase ? 'sin base local' : 'no terminó' });
    escTotal += 1;
    listo(false, sinBase ? '(sin base local)' : '(no terminó)');
    continue;
  }
  const ok = Number(m[1]), bad = Number(m[2]);
  escOk += ok; escTotal += ok + bad;
  escRes.set(name, { ok: bad === 0 && r.ok, nota: `${ok}/${ok + bad}` });
  listo(bad === 0, `${ok}/${ok + bad}`);
}
const ptsEsc = escTotal > 0 ? 15 * escOk / escTotal : 0;

// ── 4. Áreas críticas con prueba ───────────────────────────────────────────
const { areas } = JSON.parse(readFileSync(join(DIR, 'areas.json'), 'utf8'));
const areaRows = areas.map((a) => {
  let ok = false;
  if (a.prueba?.startsWith('unit:')) {
    const file = a.prueba.slice(5);
    ok = existsSync(join(ROOT, file)) && (file.startsWith('apps/web') ? tWeb.ok : tApi.ok);
  } else if (a.prueba?.startsWith('escenario:')) {
    ok = escRes.get(a.prueba.slice(10))?.ok === true;
  }
  return { ...a, ok };
});
const pesoAreas = areaRows.reduce((s, a) => s + a.peso, 0);
const ptsAreas = 20 * areaRows.filter((a) => a.ok).reduce((s, a) => s + a.peso, 0) / pesoAreas;

// ── 5. Riesgos ─────────────────────────────────────────────────────────────
const PESO = { alta: 5, media: 2, baja: 1 };
const { riesgos } = JSON.parse(readFileSync(join(DIR, 'riesgos.json'), 'utf8'));
const pesoTotal = riesgos.reduce((s, r) => s + PESO[r.severidad], 0);
const pesoCerrado = riesgos.filter((r) => r.estado === 'cerrado').reduce((s, r) => s + PESO[r.severidad], 0);
const abiertos = riesgos.filter((r) => r.estado !== 'cerrado').sort((a, b) => PESO[b.severidad] - PESO[a.severidad]);
const ptsRiesgos = pesoTotal > 0 ? 25 * pesoCerrado / pesoTotal : 25;

// ── 6. Seguridad e higiene ─────────────────────────────────────────────────
paso('npm audit (producción)');
const audit = run('npm audit --omit=dev --json --registry=https://registry.npmjs.org', ROOT, 120_000);
let vulns = null;
try { vulns = JSON.parse(audit.out.slice(audit.out.indexOf('{'))).metadata?.vulnerabilities ?? null; } catch { /* sin red */ }
const ptsAudit = vulns == null ? 0 : (vulns.critical + vulns.high > 0 ? 0 : vulns.moderate > 0 ? 3 : 5);
listo(vulns != null, vulns ? `crítica ${vulns.critical}, alta ${vulns.high}, moderada ${vulns.moderate}, baja ${vulns.low}` : '(sin red: cuenta 0)');
const tracked = run('git ls-files', ROOT).out.split('\n').filter((f) => /(^|\/)\.env($|\.)/.test(f) && !/\.example$/.test(f));
const ptsSecretos = tracked.length === 0 ? 3 : 0;
const ci = join(ROOT, '.github', 'workflows', 'checks.yml');
const ptsCi = existsSync(ci) && /rowsecurity|relrowsecurity/i.test(readFileSync(ci, 'utf8')) ? 2 : 0;
const ptsHigiene = ptsAudit + ptsSecretos + ptsCi;

// ── Resultado ──────────────────────────────────────────────────────────────
const dims = [
  { id: 'checks', nombre: 'Checks verdes', pts: ptsChecks, max: 15 },
  { id: 'cobertura', nombre: 'Cobertura de lógica crítica', pts: ptsCov, max: 15 },
  { id: 'areas', nombre: 'Áreas críticas con prueba', pts: ptsAreas, max: 20 },
  { id: 'escenarios', nombre: 'Escenarios contra base local', pts: ptsEsc, max: 15 },
  { id: 'riesgos', nombre: 'Riesgos conocidos cerrados', pts: ptsRiesgos, max: 25 },
  { id: 'higiene', nombre: 'Seguridad e higiene', pts: ptsHigiene, max: 10 },
];
const total = round1(dims.reduce((s, d) => s + d.pts, 0));
const histPath = join(DIR, 'historial.json');
const historial = existsSync(histPath) ? JSON.parse(readFileSync(histPath, 'utf8')) : [];
const anterior = historial.at(-1);
const bar = (pts, max) => '█'.repeat(Math.round(20 * pts / max)).padEnd(20, '░');

console.log(`\n${'═'.repeat(64)}`);
console.log(`  ÍNDICE DE SOLIDEZ: ${total} / 100${anterior ? `   (antes ${anterior.total}, ${total - anterior.total >= 0 ? '+' : ''}${round1(total - anterior.total)})` : ''}`);
console.log(`${'═'.repeat(64)}`);
for (const d of dims) {
  const prev = anterior?.dimensiones?.[d.id];
  const delta = prev != null && round1(d.pts - prev) !== 0 ? `  ${d.pts - prev > 0 ? '+' : ''}${round1(d.pts - prev)}` : '';
  console.log(`  ${d.nombre.padEnd(30)} ${bar(d.pts, d.max)} ${String(round1(d.pts)).padStart(5)} / ${d.max}${delta}`);
}

console.log('\n  Cobertura por módulo crítico (líneas / ramas):');
for (const r of covRows) console.log(`    ${r.f.padEnd(28)} ${String(r.line).padStart(6)}% ${String(r.branch).padStart(6)}%${r.line === 0 ? '   ← sin tests' : ''}`);
console.log(`\n  Riesgos: ${riesgos.length - abiertos.length} cerrados, ${abiertos.length} abiertos (peso ${pesoCerrado}/${pesoTotal})`);
if (sinBase) console.log('\n  ⚠ Los escenarios no encontraron la base local: cuentan 0. Levantá el Postgres local y volvé a medir.');

console.log('\n  Para subir el índice (lo que más pesa primero):');
const acciones = [
  ...abiertos.map((r) => ({ pts: 25 * PESO[r.severidad] / pesoTotal, txt: `[riesgo ${r.severidad}] ${r.accion ?? r.descripcion}` })),
  ...areaRows.filter((a) => !a.ok).map((a) => ({ pts: 20 * a.peso / pesoAreas, txt: `[sin prueba] ${a.nombre}` })),
].sort((a, b) => b.pts - a.pts).slice(0, 7);
for (const a of acciones) console.log(`    +${round1(a.pts).toFixed(1).padStart(4)}  ${a.txt}`);
console.log('');

if (!args.has('--sin-guardar')) {
  const commit = run('git rev-parse --short HEAD', ROOT).out.trim();
  const dirty = run('git status --porcelain', ROOT).out.trim().length > 0;
  historial.push({
    fecha: new Date().toISOString(),
    commit: `${commit}${dirty ? '+cambios' : ''}`,
    total,
    dimensiones: Object.fromEntries(dims.map((d) => [d.id, round1(d.pts)])),
    tests: { api: tApi.pass, web: tWeb.pass },
    riesgos_abiertos: abiertos.length,
  });
  writeFileSync(histPath, `${JSON.stringify(historial, null, 2)}\n`);
  console.log(`  Guardado en scripts/solidez/historial.json (${historial.length} mediciones).\n`);
}
// Exit 1 si un check o un escenario falló: /subir lo usa como compuerta (no se sube en rojo).
// Los escenarios sin base local NO cuentan como falla (avisan arriba), para no trabar al que no la tiene.
const escFallaron = [...escRes.values()].some((r) => !r.ok && r.nota !== 'sin base local' && r.nota !== 'no se corrió');
process.exit(checks.every(Boolean) && !escFallaron ? 0 : 1);
