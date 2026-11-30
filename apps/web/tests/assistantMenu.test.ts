import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildAssistantMenu } from '../src/lib/assistantMenu.ts';

// Domingo 29/11/2026 a las 02:00 UTC = sábado 28/11 a las 23:00 en Buenos Aires.
const ahora = new Date('2026-11-29T02:00:00Z');
const opciones = (tablero: boolean, id: string) => buildAssistantMenu(ahora, { tablero }).find((g) => g.id === id)!.opciones;

test('el menú tiene los temas principales, sin textos repetidos', () => {
  const menu = buildAssistantMenu(ahora, { tablero: true });
  assert.deepEqual(menu.map((g) => g.id), ['tickets', 'estadisticas', 'ordenes', 'disponibilidad', 'recomendadores', 'productos', 'guias']);
  const textos = menu.flatMap((g) => g.opciones.map((o) => o.texto));
  assert.equal(new Set(textos).size, textos.length);
});

test('las opciones que esperan un dato dejan la frase abierta; las demás son preguntas completas', () => {
  for (const o of buildAssistantMenu(ahora, { tablero: true }).flatMap((g) => g.opciones)) {
    if (o.completar) assert.match(o.pregunta, / $/, o.texto);
    else assert.match(o.pregunta, /[.?]$/, o.texto);
  }
});

test('las fechas son las de Buenos Aires, no las del reloj en UTC', () => {
  assert.match(opciones(true, 'estadisticas')[0].pregunta, /hoy, 28\/11\/2026/);
  assert.match(opciones(true, 'estadisticas')[1].pregunta, /del 01\/11\/2026 al 28\/11\/2026/);
  assert.match(opciones(true, 'estadisticas')[3].pregunta, /del 30\/10\/2026 al 28\/11\/2026/);
  assert.match(opciones(true, 'disponibilidad')[0].pregunta, /hoy, 28\/11\/2026/);
  // Es sábado: "cupos del sábado" es hoy.
  assert.match(opciones(true, 'disponibilidad')[1].pregunta, /sábado 28\/11\/2026/);
  const lunes = buildAssistantMenu(new Date('2026-11-30T15:00:00Z'), { tablero: true }).find((g) => g.id === 'disponibilidad')!;
  assert.match(lunes.opciones[1].pregunta, /sábado 05\/12\/2026/);
});

test('sin tablero conectado no se ofrece consultarlo, pero sí armar tickets', () => {
  assert.deepEqual(opciones(false, 'tickets').map((o) => o.texto), ['Reportar una falla', 'Pedir una mejora o función nueva']);
  assert.equal(opciones(true, 'tickets').length, 5);
});
