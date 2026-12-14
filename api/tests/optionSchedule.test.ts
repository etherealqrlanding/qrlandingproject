import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveOptionSchedule } from '../src/services/optionScheduleLogic.js';

const casa = {
  dinner_show_time_es: 'Cena desde 19:00 hs',
  show_only_time_es: 'Show desde 20:15 hs',
  dinner_transfer_window_es: 'Traslado entre 18:30 y 19:00 hs',
  show_only_transfer_window_es: 'Traslado entre 19:30 y 20:00 hs',
};

test('con cena: suma la hora del show y deja el traslado de la cena', () => {
  const r = resolveOptionSchedule(casa, { has_dinner: true, show_only_time_enabled: false });
  assert.equal(r.dinner_time_es, 'Cena desde 19:00 hs');
  assert.equal(r.show_time_es, 'Show desde 20:15 hs');
  assert.equal(r.pickup_window_es, 'Traslado entre 18:30 y 19:00 hs');
});

test('solo show: sin cena y con su propio traslado', () => {
  const r = resolveOptionSchedule(casa, { has_dinner: false, show_only_time_enabled: true });
  assert.equal(r.dinner_time_es, null);
  assert.equal(r.show_time_es, 'Show desde 20:15 hs');
  assert.equal(r.pickup_window_es, 'Traslado entre 19:30 y 20:00 hs');
});

test('cena y solo show a la vez: el show sale una sola vez y van las dos ventanas', () => {
  const r = resolveOptionSchedule(casa, { has_dinner: true, show_only_time_enabled: true });
  assert.equal(r.show_time_es, 'Show desde 20:15 hs');
  assert.equal(r.pickup_window_es, 'Traslado entre 18:30 y 19:00 hs · Traslado entre 19:30 y 20:00 hs');
});

test('sin cena ni solo show no muestra horarios; casa sin hora de show no inventa', () => {
  const nada = resolveOptionSchedule(casa, { has_dinner: false, show_only_time_enabled: false });
  assert.deepEqual(nada, { dinner_time_es: null, show_time_es: null, pickup_window_es: null });
  const sinShow = resolveOptionSchedule({ ...casa, show_only_time_es: null }, { has_dinner: true, show_only_time_enabled: false });
  assert.equal(sinShow.show_time_es, null);
});

test('si el texto de la cena ya trae el show, no se repite', () => {
  const r = resolveOptionSchedule({ ...casa, dinner_show_time_es: 'Cena desde 20:00. Show desde 22:00.' }, { has_dinner: true, show_only_time_enabled: false });
  assert.equal(r.show_time_es, null);
});
