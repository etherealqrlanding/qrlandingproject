import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fechasLegibles } from '../src/services/fechasLegibles.js';

test('fechas a día/mes/año', () => {
  assert.equal(fechasLegibles('<strong>2026-12-13</strong> (antes 2026-12-01).'), '<strong>13/12/2026</strong> (antes 01/12/2026).');
  assert.equal(fechasLegibles('Reserva del 2026-12-13'), 'Reserva del 13/12/2026');
});

test('no toca direcciones, identificadores ni horas ISO', () => {
  for (const t of ['https://x.com/a/2026-12-13', '?date=2026-12-13', 'abc-2026-12-13', '2026-12-13T10:00:00Z', '3a36aac4-a8ed-4ad1-96b2-b129c8c5bff8']) {
    assert.equal(fechasLegibles(t), t);
  }
});
