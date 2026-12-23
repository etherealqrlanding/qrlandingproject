import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { GUIDE_VIDEOS, visibleGuideVideos, canSeeGuideVideo, type GuideVideo } from '../src/lib/guideVideos.ts';

const ids = (a: { id: string }[]) => a.map((v) => v.id);

test('cuenta con efectivo y sin tarjeta: ve los generales y el de efectivo', () => {
  const v = visibleGuideVideos({ is_permanent: true, card_enabled: false });
  assert.ok(ids(v).includes('efectivo'));
  assert.ok(ids(v).includes('qr-y-alias'));
});

test('cuenta SIN efectivo (solo tarjeta): no ve el video de efectivo', () => {
  const v = visibleGuideVideos({ is_permanent: false, card_enabled: true });
  assert.ok(!ids(v).includes('efectivo'));
  assert.ok(ids(v).includes('ordenes-y-liquidaciones'));
});

test('el video de tarjeta lo ve solo quien tiene tarjeta habilitada (y no depende del efectivo)', () => {
  assert.ok(ids(visibleGuideVideos({ is_permanent: false, card_enabled: true })).includes('tarjeta'));
  assert.ok(ids(visibleGuideVideos({ is_permanent: true, card_enabled: true })).includes('tarjeta'));
  assert.ok(!ids(visibleGuideVideos({ is_permanent: true, card_enabled: false })).includes('tarjeta'));
  assert.ok(!ids(visibleGuideVideos(null)).includes('tarjeta'));
});

test('el video de Mi equipo lo ve solo quien tiene el equipo habilitado', () => {
  assert.ok(ids(visibleGuideVideos({ is_permanent: false, card_enabled: false, team_enabled: true })).includes('equipo'));
  assert.ok(!ids(visibleGuideVideos({ is_permanent: true, card_enabled: true, team_enabled: false })).includes('equipo'));
  assert.ok(!ids(visibleGuideVideos({ is_permanent: true, card_enabled: true })).includes('equipo'));
});

test('los videos generales los ve cualquier cuenta, incluso sin sesión cargada todavía', () => {
  const generales = GUIDE_VIDEOS.filter((x) => x.audience === 'todos').map((x) => x.id);
  assert.ok(generales.length >= 2);
  assert.deepEqual(ids(visibleGuideVideos({ is_permanent: false, card_enabled: false })), generales);
  assert.deepEqual(ids(visibleGuideVideos(null)), generales);
});

test('audiencia «tarjeta» solo para cuentas con tarjeta habilitada', () => {
  const ejemplo: GuideVideo = { ...GUIDE_VIDEOS[0], id: 'x', audience: 'tarjeta' };
  assert.equal(canSeeGuideVideo(ejemplo, { is_permanent: true, card_enabled: false }), false);
  assert.equal(canSeeGuideVideo(ejemplo, { is_permanent: false, card_enabled: true }), true);
});

test('se respeta el orden del catálogo', () => {
  const v = visibleGuideVideos({ is_permanent: true, card_enabled: true });
  assert.deepEqual(ids(v), ids(GUIDE_VIDEOS).filter((id) => ids(v).includes(id)));
});

test('catálogo sano: ids únicos, textos completos y los archivos existen en public/guia', () => {
  assert.equal(new Set(ids(GUIDE_VIDEOS)).size, GUIDE_VIDEOS.length);
  for (const v of GUIDE_VIDEOS) {
    assert.ok(v.title && v.summary && /^\d+:\d\d$/.test(v.duration), v.id);
    assert.ok(v.learn.length >= 2, `${v.id}: «qué vas a aprender» vacío`);
    for (const f of [v.src, v.poster]) assert.ok(existsSync(join(import.meta.dirname, '..', 'public', f)), `falta ${f}`);
  }
});
