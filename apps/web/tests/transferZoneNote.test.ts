import { test } from 'node:test';
import assert from 'node:assert/strict';
import { transferZoneNote } from '../src/lib/pricing.ts';
import type { ProductOption } from '../src/types/api.ts';

const op = (centro: number, palermo: number | null) => ({ transfer_price_usd: centro, transfer_price_usd_palermo: palermo }) as ProductOption;

test('centro gratis y Palermo con cargo: dice "incluido" desde el centro y el precio de Palermo aparte', () => {
  const n = transferZoneNote(op(0, 9));
  assert.equal(n.key, 'product.transfer_zone_note_free_centro');
  assert.equal(n.params.price, '9');
});

test('Palermo gratis y el resto con cargo: la inversa', () => {
  const n = transferZoneNote(op(12, 0));
  assert.equal(n.key, 'product.transfer_zone_note_free_palermo');
  assert.equal(n.params.price, '12');
});

test('las dos zonas con cargo, o sin tarifa de Palermo: el aviso de siempre', () => {
  assert.equal(transferZoneNote(op(10, 15)).key, 'product.transfer_zone_note');
  assert.equal(transferZoneNote(op(0, null)).key, 'product.transfer_zone_note');
});
