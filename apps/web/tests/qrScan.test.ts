import { test } from 'node:test';
import assert from 'node:assert/strict';
import { countsAsNewScan, qrCodeFromUrl } from '../src/lib/qrScan';
import { escaneos, firstPickable, lastDays, rangeLabel, scanPeriod, type QrScans } from '../src/lib/sellerQrScans';
import { sellerQrUrl } from '../../../api/src/services/sellerQrLogic';

const deUrl = (u: string) => { const x = new URL(u, 'https://tangoqr.net'); return qrCodeFromUrl(x.pathname, x.searchParams); };

test('la dirección que imprime el servidor en el QR se reconoce como escaneo', () => {
  assert.equal(deUrl(sellerQrUrl('https://tangoqr.net', 'REC-3I7L')), 'REC-3I7L');
});
test('los links compartidos no son escaneos', () => {
  for (const u of ['/foco.toro', '/?ref=foco.toro', '/shows?ref=REC-3I7L', '/shows/x?ref=REC-3I7L', '/?ref=REC-3I7L&via=link', '/?ref=REC-3I7L&fbclid=1', '/', '/?ref=a']) {
    assert.equal(deUrl(u), null, u);
  }
});
test('el mismo celular cuenta una vez cada 30 minutos, por recomendador', () => {
  const m = new Map<string, string>();
  const s = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); } };
  const t = 1_800_000_000_000;
  assert.equal(countsAsNewScan('A-1', s, t), true);
  assert.equal(countsAsNewScan('A-1', s, t + 29 * 60_000), false);
  assert.equal(countsAsNewScan('B-1', s, t + 1), true);
  assert.equal(countsAsNewScan('A-1', s, t + 30 * 60_000), true);
  assert.equal(countsAsNewScan('A-1', null, t), true);
});

const ultimos = (d: QrScans, n: number) => { const { from, to } = lastDays(d, n); return scanPeriod(d, from, to); };
const dias = (scans: number[]) => scans.map((n, i) => ({ day: new Date(Date.UTC(2026, 11, 25) - (scans.length - 1 - i) * 86_400_000).toISOString().slice(0, 10), scans: n }));
const llenos = (f: (i: number) => number) => dias(Array.from({ length: 60 }, (_, i) => f(i)));

test('suma el período con hoy incluido y compara con el anterior', () => {
  const d = { since: '2026-01-01', days: llenos((i) => (i >= 53 ? 2 : 1)) };
  assert.deepEqual([ultimos(d, 7).total, ultimos(d, 7).comparison], [14, '7 más que los 7 días anteriores']);
  assert.equal(ultimos(d, 1).comparison, 'Igual que ayer');
  assert.equal(ultimos(d, 30).total, 37);
  assert.equal(ultimos(d, 30).bars.length, 30);
});
test('si bajó, el texto es neutro', () => {
  const d = { since: '2026-01-01', days: llenos((i) => (i >= 53 ? 0 : 1)) };
  assert.equal(ultimos(d, 7).comparison, 'Los 7 días anteriores: 7 escaneos');
  assert.equal(ultimos({ ...d, days: llenos((i) => (i === 58 ? 1 : 0)) }, 1).comparison, 'Ayer: 1 escaneo');
});
test('recién empezado a contar: sin comparación y los días previos no figuran como cero', () => {
  const p = ultimos({ since: '2026-12-23', days: llenos((i) => (i >= 57 ? 3 : 0)) }, 7);
  assert.equal(p.comparison, null);
  assert.equal(p.countedFrom, '23/12/2026');
  assert.deepEqual(p.bars.map((b) => b.counted), [false, false, false, false, true, true, true]);
  assert.equal(ultimos({ since: '2026-12-25', days: llenos(() => 0) }, 1).countedFrom, null);
});
test('singular y plural', () => { assert.equal(escaneos(1), '1 escaneo'); assert.equal(escaneos(0), '0 escaneos'); });
test('un día puntual y un rango elegidos en el calendario', () => {
  const d = { since: '2026-01-01', days: llenos((i) => i) }; // i = 59 es hoy, 25/12
  const dia = scanPeriod(d, '2026-12-20', '2026-12-20');
  assert.deepEqual([dia.length, dia.total, dia.comparison], [1, 54, '1 más que el día anterior']);
  const dos = scanPeriod(d, '2026-12-20', '2026-12-21');
  assert.deepEqual([dos.total, dos.comparison, dos.bars.length], [109, '4 más que los 2 días anteriores', 2]);
  assert.equal(rangeLabel('2026-12-20', '2026-12-21'), '20/12 al 21/12');
  assert.equal(rangeLabel('2026-12-20', '2026-12-20'), '20/12');
  // Al principio de los datos no hay período anterior completo.
  assert.equal(scanPeriod(d, d.days[0].day, d.days[2].day).comparison, null);
});
test('un período largo se agrupa por semana sin perder escaneos', () => {
  const d = { since: '2026-01-01', days: dias(Array.from({ length: 200 }, () => 1)) };
  const p = ultimos(d, 100);
  assert.deepEqual([p.total, p.bars.length, p.bars[0].scans, p.bars[14].scans], [100, 15, 2, 7]);
  assert.equal(p.bars.reduce((s, b) => s + b.scans, 0), 100);
  assert.equal(p.bars[14].to, '2026-12-25');
});
test('el calendario no deja elegir días en que todavía no se contaba', () => {
  assert.equal(firstPickable({ since: '2026-12-23', days: llenos(() => 0) }), '2026-12-23');
  assert.equal(firstPickable({ since: '2026-01-01', days: llenos(() => 0) }), '2026-10-27');
});
