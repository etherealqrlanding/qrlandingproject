// IP del cliente detrás de Render y avisos en vivo del portal: dos fallas que vivieron en
// producción sin que ningún test las viera (ver trustProxy.ts y routes/seller/index.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { TRUST_PROXY } from '../src/trustProxy.js';

async function ipVista(xff: string): Promise<string> {
  const app = express();
  app.set('trust proxy', TRUST_PROXY);
  app.get('/', (req, res) => { res.send(req.ip); });
  const srv = app.listen(0);
  const { port } = srv.address() as AddressInfo;
  try {
    return await new Promise((resolve, reject) => {
      http.get({ port, headers: { 'x-forwarded-for': xff } }, (res) => {
        let body = '';
        res.on('data', (d) => { body += d; });
        res.on('end', () => resolve(body));
      }).on('error', reject);
    });
  } finally { srv.close(); }
}

test('la IP del cliente es la pública, no el salto interno de Render', async () => {
  assert.equal(await ipVista('181.45.2.9, 10.25.83.64'), '181.45.2.9');
});

test('un cliente no puede falsificar su IP agregando una al header', async () => {
  assert.equal(await ipVista('6.6.6.6, 181.45.2.9, 10.25.83.64'), '181.45.2.9');
});

test('el aviso en vivo del portal se declara antes del login por header', () => {
  // EventSource no puede mandar Authorization: si la ruta queda después de
  // requireSeller, el middleware la rechaza siempre (pasó en prod hasta el 2026-12-07).
  const seller = readFileSync(new URL('../src/routes/seller/index.ts', import.meta.url), 'utf8');
  assert.ok(seller.indexOf("'/me/notifications/stream'") > 0);
  assert.ok(seller.indexOf("'/me/notifications/stream'") < seller.indexOf('sellerRouter.use(requireSeller)'));
  const admin = readFileSync(new URL('../src/routes/admin/index.ts', import.meta.url), 'utf8');
  assert.ok(admin.indexOf("'/notifications/stream'") < admin.indexOf('adminRouter.use(requireAdmin)'));
});

test('detrás de Cloudflare cuenta la IP real del cliente (CF-Connecting-IP)', async () => {
  const { clientIp } = await import('../src/trustProxy.js');
  assert.equal(clientIp({ 'cf-connecting-ip': '181.45.2.9' }, '198.41.230.78'), '181.45.2.9');
  assert.equal(clientIp({ 'cf-connecting-ip': '2800:810:4:1::5' }, '198.41.230.78'), '2800:810:4:1::5');
  // Sin header o con basura se usa req.ip (local, tests).
  assert.equal(clientIp({}, '127.0.0.1'), '127.0.0.1');
  assert.equal(clientIp({ 'cf-connecting-ip': 'no-es-ip' }, '127.0.0.1'), '127.0.0.1');
});
