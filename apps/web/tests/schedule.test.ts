import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildHouseScheduleLines, buildHouseScheduleSummary } from '../src/lib/schedule.ts';

const aljibe = { dinner_show_time_es: 'Cena desde 19:00 hs', show_only_time_es: 'Show desde 20:15 hs' };

test('la casa muestra una línea por tipo de servicio, sin ventanas de traslado', () => {
  const lines = buildHouseScheduleLines({ ...aljibe, dinner_transfer_window_es: 'Traslado entre 18:30 y 19:00 hs' } as typeof aljibe);
  assert.deepEqual(lines, [
    { kind: 'dinner', text: 'Cena desde 19:00 hs · Show desde 20:15 hs' },
    { kind: 'show_only', text: 'Show desde 20:15 hs' },
  ]);
  assert.ok(!lines.some((l) => /traslado/i.test(l.text)));
});

test('si la cena ya menciona el show no lo repite', () => {
  const lines = buildHouseScheduleLines({ dinner_show_time_es: 'Cena desde 20:00. Show desde 22:00.', show_only_time_es: 'Show desde 22:00' });
  assert.equal(lines[0].text, 'Cena desde 20:00. Show desde 22:00.');
});

test('casa con un solo tipo de servicio: una línea; sin datos: nada', () => {
  assert.equal(buildHouseScheduleLines({ dinner_show_time_es: null, show_only_time_es: 'Show desde 21:00 hs' }).length, 1);
  assert.equal(buildHouseScheduleSummary({ dinner_show_time_es: null, show_only_time_es: null }), null);
});

test('resumen en una línea para el portal del recomendador', () => {
  assert.equal(buildHouseScheduleSummary(aljibe), 'Con cena: Cena desde 19:00 hs · Show desde 20:15 hs · Solo show: Show desde 20:15 hs');
});
