// Verificación pura de firmas de webhooks (sin Express ni config, testeada en webhookSignature.test.ts).
// Las dos devuelven false ante cualquier dato faltante o inválido: nunca tiran.
import crypto from 'node:crypto';

const safeEqual = (a: string, b: string): boolean => {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && crypto.timingSafeEqual(ab, bb);
};

/**
 * Mercado Pago: header x-signature "ts=...,v1=...". Firma = hex(HMAC_SHA256(secret,
 * `id:{data.id};request-id:{x-request-id};ts:{ts};`)). Según la doc de MP, un data.id
 * alfanumérico va en minúsculas en el manifest.
 */
export function verifyMpSignature(signatureHeader: string, requestId: string, dataId: string, secret: string): boolean {
  if (!signatureHeader || !secret) return false;
  const parts = Object.fromEntries(
    signatureHeader.split(',').map((p) => {
      const i = p.indexOf('=');
      return i < 0 ? [p.trim(), ''] : [p.slice(0, i).trim(), p.slice(i + 1).trim()];
    }),
  );
  const ts = parts.ts;
  const v1 = parts.v1;
  if (!ts || !v1) return false;
  const id = /^[a-z0-9]+$/i.test(dataId) ? dataId.toLowerCase() : dataId;
  const manifest = `id:${id};request-id:${requestId};ts:${ts};`;
  const expected = crypto.createHmac('sha256', secret).update(manifest).digest('hex');
  return safeEqual(expected, v1);
}

/**
 * Standard Webhooks / Svix (lo que usa Nautt, secreto con prefijo (nautt_)?whsec_).
 * Firma = base64(HMAC_SHA256(bytesDelSecreto, `${id}.${ts}.` + rawBody)). El header trae una o
 * más firmas separadas por espacio ("v1,<firma>"). Tolerancia ±5 min contra replays.
 */
export function verifyStandardWebhookSignature(input: {
  id: string | undefined;
  timestamp: string | undefined;
  signature: string | undefined;
  rawBody: Buffer | undefined;
  secret: string;
  nowMs?: number;
}): boolean {
  try {
    const { id, timestamp, signature, rawBody, secret } = input;
    if (!id || !timestamp || !signature || !rawBody || !secret) return false;
    const tsNum = Number(timestamp);
    const nowSec = Math.floor((input.nowMs ?? Date.now()) / 1000);
    if (!Number.isFinite(tsNum) || Math.abs(nowSec - tsNum) > 300) return false;
    const secretBytes = Buffer.from(secret.replace(/^(nautt_)?whsec_/, ''), 'base64');
    const signed = Buffer.concat([Buffer.from(`${id}.${timestamp}.`), rawBody]);
    const expected = crypto.createHmac('sha256', secretBytes).update(signed).digest('base64');
    return signature.split(' ').some((part) => safeEqual(part.includes(',') ? part.slice(part.indexOf(',') + 1) : part, expected));
  } catch {
    return false;
  }
}
