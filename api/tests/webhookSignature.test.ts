import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { verifyMpSignature, verifyStandardWebhookSignature } from '../src/services/webhookSignature.ts';

// ── Mercado Pago ──
const MP_SECRET = 'secreto-de-prueba';
const mpSign = (dataId: string, requestId: string, ts: string, secret = MP_SECRET) =>
  crypto.createHmac('sha256', secret).update(`id:${dataId};request-id:${requestId};ts:${ts};`).digest('hex');

test('MP: firma válida', () => {
  const v1 = mpSign('123456', 'req-1', '1700000000');
  assert.equal(verifyMpSignature(`ts=1700000000,v1=${v1}`, 'req-1', '123456', MP_SECRET), true);
});

test('🔴 MP: firma con otro secreto, otro pago u otro request se rechaza', () => {
  const v1 = mpSign('123456', 'req-1', '1700000000');
  assert.equal(verifyMpSignature(`ts=1700000000,v1=${v1}`, 'req-1', '999999', MP_SECRET), false);
  assert.equal(verifyMpSignature(`ts=1700000000,v1=${v1}`, 'req-2', '123456', MP_SECRET), false);
  assert.equal(verifyMpSignature(`ts=1700000000,v1=${v1}`, 'req-1', '123456', 'otro'), false);
});

test('MP: header incompleto o vacío se rechaza sin tirar', () => {
  assert.equal(verifyMpSignature('', 'req-1', '1', MP_SECRET), false);
  assert.equal(verifyMpSignature('ts=1700000000', 'req-1', '1', MP_SECRET), false);
  assert.equal(verifyMpSignature('v1=abc', 'req-1', '1', MP_SECRET), false);
  assert.equal(verifyMpSignature('basura', 'req-1', '1', MP_SECRET), false);
});

test('MP: espacios alrededor de las partes del header se toleran', () => {
  const v1 = mpSign('42', 'r', '1700000000');
  assert.equal(verifyMpSignature(` ts=1700000000 , v1=${v1} `, 'r', '42', MP_SECRET), true);
});

test('MP: un data.id alfanumérico se firma en minúsculas (doc de MP)', () => {
  const v1 = mpSign('abc123', 'r', '1700000000');
  assert.equal(verifyMpSignature(`ts=1700000000,v1=${v1}`, 'r', 'ABC123', MP_SECRET), true);
});

// ── Nautt (Standard Webhooks / Svix) ──
const keyBytes = Buffer.from('clave-de-prueba-nautt-32-bytes!!');
const SECRET = `whsec_${keyBytes.toString('base64')}`;
const body = Buffer.from(JSON.stringify({ event: 'order.paid', data: { uuid: 'u-1' } }));
const NOW = 1_700_000_000_000;
const ts = String(NOW / 1000);
const sign = (id: string, t: string, raw: Buffer, key = keyBytes) =>
  crypto.createHmac('sha256', key).update(Buffer.concat([Buffer.from(`${id}.${t}.`), raw])).digest('base64');

test('Nautt: firma válida', () => {
  const s = sign('msg-1', ts, body);
  assert.equal(verifyStandardWebhookSignature({ id: 'msg-1', timestamp: ts, signature: `v1,${s}`, rawBody: body, secret: SECRET, nowMs: NOW }), true);
});

test('Nautt: acepta el prefijo nautt_whsec_ y varias firmas separadas por espacio', () => {
  const s = sign('msg-1', ts, body);
  assert.equal(verifyStandardWebhookSignature({
    id: 'msg-1', timestamp: ts, signature: `v1,firmavieja v1,${s}`, rawBody: body, secret: `nautt_${SECRET}`, nowMs: NOW,
  }), true);
});

test('🔴 Nautt: un body alterado se rechaza', () => {
  const s = sign('msg-1', ts, body);
  const otro = Buffer.from(JSON.stringify({ event: 'order.paid', data: { uuid: 'u-2' } }));
  assert.equal(verifyStandardWebhookSignature({ id: 'msg-1', timestamp: ts, signature: `v1,${s}`, rawBody: otro, secret: SECRET, nowMs: NOW }), false);
});

test('🔴 Nautt: un webhook de hace más de 5 minutos se rechaza (replay)', () => {
  const viejo = String(NOW / 1000 - 301);
  const s = sign('msg-1', viejo, body);
  assert.equal(verifyStandardWebhookSignature({ id: 'msg-1', timestamp: viejo, signature: `v1,${s}`, rawBody: body, secret: SECRET, nowMs: NOW }), false);
});

test('Nautt: faltan headers o el body crudo → se rechaza sin tirar', () => {
  const s = sign('msg-1', ts, body);
  assert.equal(verifyStandardWebhookSignature({ id: undefined, timestamp: ts, signature: `v1,${s}`, rawBody: body, secret: SECRET, nowMs: NOW }), false);
  assert.equal(verifyStandardWebhookSignature({ id: 'msg-1', timestamp: ts, signature: `v1,${s}`, rawBody: undefined, secret: SECRET, nowMs: NOW }), false);
  assert.equal(verifyStandardWebhookSignature({ id: 'msg-1', timestamp: 'no-es-numero', signature: `v1,${s}`, rawBody: body, secret: SECRET, nowMs: NOW }), false);
});

test('Nautt: firmada con otra clave se rechaza', () => {
  const s = sign('msg-1', ts, body, Buffer.from('otra-clave'));
  assert.equal(verifyStandardWebhookSignature({ id: 'msg-1', timestamp: ts, signature: `v1,${s}`, rawBody: body, secret: SECRET, nowMs: NOW }), false);
});
