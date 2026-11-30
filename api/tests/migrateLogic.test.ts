import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planMigrations, describeDbHost } from '../src/migrateLogic.ts';

const files = ['002_b.sql', '001_a.sql', '003_c.sql', 'README.md'];

test('sin lista confirmada: devuelve las pendientes en orden alfabético e ignora lo que no es .sql', () => {
  const plan = planMigrations(files, new Set(['001_a.sql']));
  assert.deepEqual(plan, { ok: true, pending: ['002_b.sql', '003_c.sql'] });
});

test('lista confirmada igual a lo pendiente (en cualquier orden): ok', () => {
  const plan = planMigrations(files, new Set(['001_a.sql']), ['003_c.sql', ' 002_b.sql ']);
  assert.equal(plan.ok, true);
});

test('hay una pendiente que el dev no confirmó: aborta y la nombra', () => {
  const plan = planMigrations(files, new Set(['001_a.sql']), ['002_b.sql']);
  assert.equal(plan.ok, false);
  assert.match(plan.ok ? '' : plan.error, /no confirmaste: 003_c\.sql/);
});

test('confirmó una que ya estaba aplicada: aborta y la nombra', () => {
  const plan = planMigrations(files, new Set(['001_a.sql', '002_b.sql']), ['002_b.sql', '003_c.sql']);
  assert.equal(plan.ok, false);
  assert.match(plan.ok ? '' : plan.error, /no están pendientes.*002_b\.sql/);
});

test('lista confirmada vacía con nada pendiente: ok, no hay nada que aplicar', () => {
  assert.deepEqual(planMigrations(files, new Set(files), []), { ok: true, pending: [] });
});

test('el host se muestra sin usuario ni contraseña', () => {
  const host = describeDbHost('postgresql://usuario:secreto@db.ejemplo.local:5432/postgres');
  assert.equal(host, 'db.ejemplo.local');
  assert.doesNotMatch(host, /secreto/);
  assert.equal(describeDbHost('no-es-url'), '(URL inválida)');
});
