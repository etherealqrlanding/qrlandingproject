// Runner de migraciones simple: aplica .sql en orden alfabético y registra en schema_migrations.
//
// Flags (los usa .claude/scripts/migrar.sh para las bases remotas; en local no hacen falta):
//   --estado                 solo lista lo pendiente, no aplica nada.
//   --esperadas=a.sql,b.sql  aplica solo si lo pendiente es exactamente esa lista (ver migrateLogic.ts).
import { readdir, readFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pool } from './db.js';
import { config } from './config.js';
import { planMigrations, describeDbHost } from './migrateLogic.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = join(__dirname, '..', 'migrations');

const args = process.argv.slice(2);
const soloEstado = args.includes('--estado');
const esperadasArg = args.find((a) => a.startsWith('--esperadas='));
const esperadas = esperadasArg === undefined ? undefined : esperadasArg.slice('--esperadas='.length).split(',');

async function getAppliedMigrations(): Promise<Set<string>> {
  try {
    const { rows } = await pool.query<{ filename: string }>('SELECT filename FROM schema_migrations');
    return new Set(rows.map((r) => r.filename));
  } catch {
    // tabla aún no existe; primera corrida
    return new Set();
  }
}

async function run() {
  console.log(`Base: ${describeDbHost(config.DATABASE_URL)}`);
  const files = await readdir(MIGRATIONS_DIR);

  const plan = planMigrations(files, await getAppliedMigrations(), esperadas);
  const pending = plan.pending;

  if (soloEstado) {
    console.log(pending.length ? `Pendientes (${pending.length}):\n${pending.map((f) => `  - ${f}`).join('\n')}` : 'Pendientes (0)');
    return;
  }
  if (!plan.ok) {
    console.error(`✗ ${plan.error}`);
    process.exitCode = 1;
    return;
  }

  if (pending.length === 0) {
    console.log('✅ All migrations are up to date.');
    return;
  }

  console.log(`▶ Applying ${pending.length} migration(s)...`);

  for (const file of pending) {
    const path = join(MIGRATIONS_DIR, file);
    const sql = await readFile(path, 'utf-8');
    const client = await pool.connect();
    // Una migración puede contar qué hizo con RAISE WARNING (los NOTICE de "ya existe" no se muestran).
    client.on('notice', (n) => { if (n.severity === 'WARNING') console.log(`  · ${n.message}`); });
    try {
      await client.query('BEGIN');
      await client.query(sql);
      await client.query(
        'INSERT INTO schema_migrations (filename) VALUES ($1) ON CONFLICT DO NOTHING',
        [file],
      );
      await client.query('COMMIT');
      console.log(`  ✓ ${file}`);
    } catch (err) {
      await client.query('ROLLBACK');
      console.error(`  ✗ ${file} failed:`, err);
      throw err;
    } finally {
      client.release();
    }
  }

  console.log('✅ Migrations complete.');
}

run()
  .catch((err) => {
    console.error('Migration failed:', err);
    process.exit(1);
  })
  .finally(() => pool.end());
