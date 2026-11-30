import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ticketSchema, ticketInputSchema, formatTicket, codedTitle, type Ticket } from '../src/assistant/ticket.ts';

const base: Ticket = {
  tipo: 'error', titulo: 'El cartel de liquidación cuenta PIX como tarjeta', prioridad: 'baja', area: 'Liquidaciones',
  que_pasa: 'El cartel dice "por Tarjeta" con ventas PIX.', causa: 'Agrupa todo lo que no es efectivo.',
  cambios: ['Cambiar el texto del cartel'], donde: 'Panel admin, ficha del recomendador, botón Liquidar.',
  criterios: ['Con una venta PIX el texto la nombra'], verificado_en_el_sistema: true,
};
const ctx = { entorno: 'Pruebas', fecha: new Date('2026-11-28T02:00:00Z') };

test('un error sale corto, con las secciones justas', () => {
  const { titulo, cuerpo } = formatTicket({ ...base, notas: ['Orden a1b2c3d4'] }, ctx);
  assert.equal(titulo, '[BUG] El cartel de liquidación cuenta PIX como tarjeta');
  assert.deepEqual(cuerpo.match(/^### .+$/gm), ['### Qué pasa', '### Por qué', '### Qué hacer', '### Listo cuando', '### Notas']);
  assert.match(cuerpo, /\*\*Dónde:\*\* Panel admin/);
  // La fecha es la de Buenos Aires: las 02:00 UTC todavía son el día anterior.
  assert.match(cuerpo, /\*\*Entorno:\*\* Pruebas · \*\*Fecha:\*\* 27\/11\/2026/);
  assert.match(cuerpo, /Causa verificada en el sistema/);
});

test('sin notas no hay sección vacía, y una mejora explica para qué', () => {
  const { titulo, cuerpo } = formatTicket({ ...base, tipo: 'mejora', verificado_en_el_sistema: false }, ctx);
  assert.match(titulo, /^\[MEJORA\]/);
  assert.match(cuerpo, /### Para qué/);
  assert.doesNotMatch(cuerpo, /### Notas/);
  assert.match(cuerpo, /Causa SIN verificar/);
});

test('un ticket incompleto o demasiado largo se rechaza para que el asistente lo rehaga', () => {
  assert.equal(ticketSchema.safeParse(base).success, true);
  for (const malo of [
    { cambios: [] }, { criterios: [] }, { causa: undefined }, { que_pasa: 'x'.repeat(451) },
    { cambios: ['uno', 'dos', 'tres', 'cuatro', 'cinco'] }, { criterios: ['uno', 'dos', 'tres', 'cuatro'] },
  ]) assert.equal(ticketSchema.safeParse({ ...base, ...malo }).success, false, JSON.stringify(malo).slice(0, 60));
});

test('el identificador sale del número de la tarjeta y reemplaza la etiqueta del título', () => {
  assert.deepEqual(codedTitle('[BUG] No suma PIX', 12), { code: 'BUG-12', name: 'BUG-12 · No suma PIX' });
  assert.equal(codedTitle('[MEJORA] Algo', 3).code, 'MEJORA-3');
  assert.deepEqual(codedTitle('Sin etiqueta', 4), { code: 'TICKET-4', name: 'TICKET-4 · Sin etiqueta' });
});

test('lo que se le pide al modelo coincide con lo que se valida', () => {
  assert.deepEqual(Object.keys(ticketInputSchema.properties).sort(), Object.keys(ticketSchema.shape).sort());
  const obligatorios = Object.entries(ticketSchema.shape).filter(([, v]) => !v.isOptional()).map(([k]) => k);
  assert.deepEqual([...ticketInputSchema.required].sort(), obligatorios.sort());
});
