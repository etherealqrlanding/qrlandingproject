import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addonBreakdown, originalBreakdown, readComposition, reductionBreakdown } from '../src/services/eventBreakdownLogic.js';

const prices = { adultUsd: 108, childUsd: 80 };
const suma = (b: { lines: { total_usd: number }[] }) => Math.round(b.lines.reduce((s, l) => s + l.total_usd, 0) * 100) / 100;

test('ampliación con adulto, infante y traslado activado: cada cosa por separado y suman el cobro', () => {
  // 1 adulto (108) + traslado activado para 3 pax (3 × 12 = 36) + 1 infante (traslado 12) = 156
  const b = addonBreakdown({
    extraAdults: 1, extraChildren: 0, extraInfants: 1, addTransfer: true,
    chargeUsd: 156, chargeArs: 200000, transferUnitPriceUsd: 12,
  }, prices);
  assert.deepEqual(b.lines.map((l) => l.key), ['adults', 'infants', 'transfer']);
  assert.equal(b.lines[0].total_usd, 108);
  assert.equal(b.lines[1].total_usd, 0);
  const t = b.lines[2];
  assert.equal(t.total_usd, 48);
  assert.equal(t.qty, 4);
  assert.equal(t.unit_usd, 12);
  assert.equal(suma(b), 156);
  assert.equal(b.kind, 'charge');
});

test('ampliación sin traslado: solo entradas y no inventa línea de traslado', () => {
  const b = addonBreakdown({
    extraAdults: 2, extraChildren: 1, extraInfants: 0, addTransfer: false,
    chargeUsd: 296, chargeArs: null, transferUnitPriceUsd: null,
  }, prices);
  assert.deepEqual(b.lines.map((l) => l.key), ['adults', 'children']);
  assert.equal(suma(b), 296);
});

test('traslado ya activo que se extiende a los pax nuevos: el resto del cobro es traslado', () => {
  const b = addonBreakdown({
    extraAdults: 1, extraChildren: 0, extraInfants: 0, addTransfer: false,
    chargeUsd: 120, chargeArs: null, transferUnitPriceUsd: null,
  }, prices);
  const t = b.lines.find((l) => l.key === 'transfer')!;
  assert.equal(t.total_usd, 12);
  assert.equal(t.qty, null);
  assert.equal(suma(b), 120);
});

test('reducción: lo devuelto se reparte entre adultos, menores y traslado', () => {
  const b = reductionBreakdown({
    origAdults: 3, origChildren: 1, origInfants: 1, newAdults: 2, newChildren: 1, newInfants: 0,
    newTransferQty: 0, refundUsd: 132, refundArs: 150000,
  }, prices);
  assert.equal(b.kind, 'refund');
  assert.deepEqual(b.lines.map((l) => l.key), ['adults', 'infants', 'transfer']);
  assert.equal(b.lines.find((l) => l.key === 'transfer')!.total_usd, 24);
  assert.equal(b.lines.find((l) => l.key === 'transfer')!.note, 'traslado dado de baja');
  assert.equal(suma(b), 132);
});

test('quitar un infante sin devolución: queda la línea sin costo y total 0', () => {
  const b = reductionBreakdown({
    origAdults: 2, origChildren: 0, origInfants: 1, newAdults: 2, newChildren: 0, newInfants: 0,
    newTransferQty: null, refundUsd: 0, refundArs: 0,
  }, prices);
  assert.equal(b.total_usd, 0);
  assert.deepEqual(b.lines.map((l) => l.key), ['infants']);
});

test('compra original: entradas, infante sin costo y traslado del grupo + infantes, sumando el subtotal', () => {
  // 2 adultos (216) + 1 menor (80) + 1 infante; traslado 3 pax × 12 = 36 + infante 12 → subtotal 344
  const b = originalBreakdown(
    { adults: 2, children: 1, infants: 1, transfer_qty: 3, infant_transfer_usd: 12, subtotal_usd: 344 }, prices, 1000,
  );
  assert.equal(b.kind, 'original');
  assert.deepEqual(b.lines.map((l) => l.key), ['adults', 'children', 'infants', 'transfer']);
  const t = b.lines[3];
  assert.equal(t.total_usd, 48);
  assert.equal(t.qty, 4);
  assert.equal(t.unit_usd, 12);
  assert.equal(suma(b), 344);
  assert.equal(b.total_ars, 344000);
});

test('compra original con traslado incluido en el precio: no suma costo pero lo muestra', () => {
  const b = originalBreakdown(
    { adults: 2, children: 0, infants: 0, transfer_qty: 2, infant_transfer_usd: 0, subtotal_usd: 216 }, prices, null,
  );
  const t = b.lines.find((l) => l.key === 'transfer')!;
  assert.equal(t.total_usd, 0);
  assert.equal(t.note, 'traslado incluido en el precio');
  assert.equal(suma(b), 216);
  assert.equal(b.total_ars, null);
});

test('ampliación sobre una reserva con traslado: con el "antes" guardado se sabe cuántos pasajeros y a qué precio', () => {
  // Antes: 2 adultos (216) + traslado 2 × 12 (24) = 240. Se suma 1 adulto: 108 + traslado 12 = 120.
  const before = { adults: 2, children: 0, infants: 0, transfer_qty: 2, infant_transfer_usd: 0, subtotal_usd: 240 };
  const after = { adults: 3, children: 0, infants: 0, transfer_qty: 3, infant_transfer_usd: 0, subtotal_usd: 360 };
  const b = addonBreakdown({
    extraAdults: 1, extraChildren: 0, extraInfants: 0, addTransfer: false,
    chargeUsd: 120, chargeArs: null, transferUnitPriceUsd: null,
  }, prices, { before, after });
  const t = b.lines.find((l) => l.key === 'transfer')!;
  assert.equal(t.qty, 1);
  assert.equal(t.unit_usd, 12);
  assert.equal(suma(b), 120);
  assert.deepEqual(b.after, { adults: 3, children: 0, infants: 0, transfer_qty: 3 });
});

test('reducción con el "antes" guardado: cuántos pasajeros dejan el traslado', () => {
  // Antes: 3 adultos (324) + traslado 3 × 12 (36) = 360. Se quita 1 adulto: 108 + 12 = 120.
  const before = { adults: 3, children: 0, infants: 0, transfer_qty: 3, infant_transfer_usd: 0, subtotal_usd: 360 };
  const b = reductionBreakdown({
    origAdults: 3, origChildren: 0, origInfants: 0, newAdults: 2, newChildren: 0, newInfants: 0,
    newTransferQty: 2, refundUsd: 120, refundArs: null,
  }, prices, { before, after: null });
  const t = b.lines.find((l) => l.key === 'transfer')!;
  assert.equal(t.qty, 1);
  assert.equal(t.unit_usd, 12);
  assert.equal(suma(b), 120);
});

test('readComposition: ignora lo incompleto y acepta números como texto', () => {
  assert.equal(readComposition(null), null);
  assert.equal(readComposition({ adults: 2 }), null);
  assert.deepEqual(
    readComposition({ adults: 2, children: 0, infants: 1, transfer_qty: '2', infant_transfer_usd: 12, subtotal_usd: '240.5' }),
    { adults: 2, children: 0, infants: 1, transfer_qty: 2, infant_transfer_usd: 12, subtotal_usd: 240.5 },
  );
});
