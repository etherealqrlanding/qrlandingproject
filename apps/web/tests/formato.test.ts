import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fechaCorta, montoUsd } from '../src/lib/formato.ts';

test('fecha y montos en un solo formato', () => {
  assert.equal(fechaCorta('2026-12-13'), '13/12/2026');
  assert.equal(fechaCorta(null), '');
  assert.equal(montoUsd(12470, 'es'), '12.470');
  assert.equal(montoUsd('12470.5', 'en'), '12.470,50'); // el idioma ya no cambia el formato
});

test('el número de reserva se muestra como #1042 y, si falta, cae a un pedazo del código largo', async () => {
  const { numeroReserva } = await import('../src/lib/formato.ts');
  assert.equal(numeroReserva(1042, '3f9a27c1-0000-4000-8000-000000000000'), '#1042');
  assert.equal(numeroReserva(1000), '#1000');
  assert.equal(numeroReserva(null, '3f9a27c1-0000-4000-8000-000000000000'), '3F9A27C1');
  assert.equal(numeroReserva(undefined), '—');
});
