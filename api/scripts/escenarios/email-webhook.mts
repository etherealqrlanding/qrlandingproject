// WEBHOOK DE ENTREGA DE MAILS (Resend): rechaza lo que no esté firmado, anota rebotes y quejas, avisa al admin
// una sola vez por aviso, une el aviso con el envío original (por el id de Resend) y no hace bucles con sus propias alertas.
//
// Desde api/: `npx tsx scripts/escenarios/email-webhook.mts` · base LOCAL, red bloqueada. Borra lo que crea.
import crypto, { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync, existsSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';

import { instalarPasarelas, usuarios, NAUTT_URL, SUPABASE_URL, PAYWAY_SITE } from '../banco/pasarelas.ts';
const PUERTO = 4994;
const SECRETO = 'whsec_' + Buffer.from('secreto-del-escenario-resend').toString('base64');
Object.assign(process.env, {
  NODE_ENV: 'test', PORT: String(PUERTO),
  WEB_ORIGIN: 'https://tangoqr-dev.onrender.com', API_PUBLIC_URL: `http://localhost:${PUERTO}`,
  WEBHOOK_PUBLIC_URL: 'https://ethereal-api-develop.onrender.com',
  MP_ACCESS_TOKEN: 'TEST-auditoria', MP_WEBHOOK_SECRET: 'secreto-de-auditoria',
  NAUTT_API_KEY: 'ntt_auditoria', NAUTT_BASE_URL: NAUTT_URL, NAUTT_WEBHOOK_TOKEN: 'token-del-banco',
  NAUTT_WEBHOOK_SECRET: 'whsec_YmFuY28tZGUtcHJ1ZWJhcw==',
  PAYWAY_MODE: 'off', PAYWAY_SITE_ID: PAYWAY_SITE,
  SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY: 'clave-de-servicio-de-la-auditoria',
  RESEND_API_KEY: 're_auditoria', RESEND_WEBHOOK_SECRET: SECRETO,
  TEST_EMAIL_OVERRIDE: 'banco@ejemplo.com', TEST_EMAIL_DRY_RUN: 'true',
  ADMIN_NOTIFICATION_EMAIL: 'admin-banco@ejemplo.com',
});
instalarPasarelas();

const { config } = await import('../../src/config.ts');
if (!/localhost|127\.0\.0\.1/.test(config.DATABASE_URL)) throw new Error('solo local');
const decir = console.log.bind(console);
for (const k of ['log', 'info', 'warn', 'error'] as const) console[k] = () => {};
const escribir = process.stdout.write.bind(process.stdout);
process.stdout.write = ((t: string | Uint8Array, ...r: any[]) => (/(GET|POST|PATCH) \/api/.test(String(t)) ? true : escribir(t, ...r))) as typeof process.stdout.write;
let ok = 0, fallas = 0;
const check = (nombre: string, pasa: boolean, detalle = '') => {
  if (pasa) ok++; else fallas++;
  decir(`${pasa ? '✓' : '✗'} ${nombre}${detalle ? `  (${detalle})` : ''}`);
};
const dormir = (ms: number) => new Promise((r) => setTimeout(r, ms));
const dirEmails = join(process.cwd(), 'tmp-test-emails');
const emails = () => (existsSync(dirEmails) ? readdirSync(dirEmails) : []);
const previos = new Set(emails());
const nuevos = () => emails().filter((f) => !previos.has(f));

const { pool } = await import('../../src/db.ts');
await import('../../src/index.ts');
await dormir(1500);

const MARCA = `ewh-${randomUUID().slice(0, 8)}`;
async function enviar(body: unknown, opciones: { id?: string; firmar?: boolean; secreto?: string; ts?: number } = {}) {
  const raw = JSON.stringify(body);
  const id = opciones.id ?? `msg_${randomUUID()}`;
  const ts = String(opciones.ts ?? Math.floor(Date.now() / 1000));
  const headers: Record<string, string> = { 'content-type': 'application/json', 'svix-id': id, 'svix-timestamp': ts };
  if (opciones.firmar !== false) {
    const clave = Buffer.from((opciones.secreto ?? SECRETO).replace(/^whsec_/, ''), 'base64');
    headers['svix-signature'] = 'v1,' + crypto.createHmac('sha256', clave).update(`${id}.${ts}.${raw}`).digest('base64');
  }
  const r = await fetch(`http://localhost:${PUERTO}/api/webhooks/resend`, { method: 'POST', headers, body: raw });
  return { status: r.status, id };
}
const eventos = async (tipo: string, emailId: string) =>
  (await pool.query(`SELECT order_id, payload FROM payment_events WHERE event_type = $1 AND payload->>'provider_id' = $2`, [tipo, emailId])).rows;

async function limpiar() {
  await dormir(600);
  await pool.query(`DELETE FROM payment_events WHERE payload->>'provider_id' LIKE $1 OR payload->>'subject' LIKE $2`, [`${MARCA}%`, `%${MARCA}%`]).catch(() => {});
  for (const f of nuevos()) { try { unlinkSync(join(dirEmails, f)); } catch { /* ya no está */ } }
}

try {
  // 1) Autenticación
  const sinFirma = await enviar({ type: 'email.bounced', data: { email_id: `${MARCA}-a` } }, { firmar: false });
  check('sin firma: 401', sinFirma.status === 401);
  const firmaMala = await enviar({ type: 'email.bounced', data: { email_id: `${MARCA}-a` } }, { secreto: 'whsec_' + Buffer.from('otro').toString('base64') });
  check('firma con otro secreto: 401', firmaMala.status === 401);
  const vieja = await enviar({ type: 'email.bounced', data: { email_id: `${MARCA}-a` } }, { ts: Math.floor(Date.now() / 1000) - 3600 });
  check('aviso viejo (replay): 401', vieja.status === 401);
  check('nada se anotó con los rechazados', (await eventos('email_bounced', `${MARCA}-a`)).length === 0);

  // 2) Rebote de un mail sin orden asociada (p. ej. recuperación de contraseña): se anota y se avisa al admin
  const idRebote = `${MARCA}-rebote`;
  const cuerpo = { type: 'email.bounced', data: { email_id: idRebote, to: ['alguien@mail.com'], subject: `Restablecé tu contraseña ${MARCA}`, bounce: { type: 'Permanent', message: 'la casilla alguien@mail.com no existe' } } };
  const r1 = await enviar(cuerpo, { id: `msg_${MARCA}_1` });
  check('rebote firmado: 200', r1.status === 200);
  await dormir(1200);
  const ev1 = await eventos('email_bounced', idRebote);
  check('el rebote queda anotado una vez', ev1.length === 1, `${ev1.length}`);
  check('no se guarda la dirección del destinatario', !JSON.stringify(ev1[0]?.payload ?? {}).includes('alguien@mail.com'));
  check('queda el motivo del rebote', /Permanent/.test(String(ev1[0]?.payload?.error)));
  const mails1 = nuevos().filter((f) => /Mail-que-no-lleg/i.test(f));
  check('el admin recibe UNA alerta', mails1.length === 1, `${mails1.length}`);
  check('la alerta no incluye la dirección', mails1.length === 1 && !readFileSync(join(dirEmails, mails1[0]), 'utf8').includes('alguien@mail.com'));

  // 3) El mismo aviso reintentado por Svix no se procesa dos veces
  const r2 = await enviar(cuerpo, { id: `msg_${MARCA}_1` });
  await dormir(600);
  check('reintento del mismo aviso: 200 sin duplicar', r2.status === 200 && (await eventos('email_bounced', idRebote)).length === 1);
  check('y sin segunda alerta', nuevos().filter((f) => /Mail-que-no-lleg/i.test(f)).length === 1);

  // 4) Un envío conocido: el aviso hereda audiencia y asunto del original
  const idConocido = `${MARCA}-conocido`;
  await pool.query(`INSERT INTO payment_events (order_id, event_type, payload) VALUES (NULL, 'email_sent', $1::jsonb)`,
    [JSON.stringify({ audience: 'CLIENTE', subject: `Tu reserva ${MARCA}`, provider_id: idConocido })]);
  await enviar({ type: 'email.complained', data: { email_id: idConocido, subject: 'otro asunto' } });
  await dormir(1200);
  const ev2 = await eventos('email_complained', idConocido);
  check('la queja se une al envío original', ev2.length === 1 && ev2[0].payload.audience === 'CLIENTE' && String(ev2[0].payload.subject).includes('Tu reserva'));
  check('la queja también avisa al admin', nuevos().filter((f) => /Mail-que-no-lleg/i.test(f)).length === 2);

  // 5) Entregado: se anota solo si el envío es conocido; de un mail desconocido no se hace nada
  await enviar({ type: 'email.delivered', data: { email_id: idConocido } });
  await enviar({ type: 'email.delivered', data: { email_id: `${MARCA}-desconocido` } });
  await dormir(800);
  check('entregado de un envío conocido queda anotado', (await eventos('email_delivered', idConocido)).length === 1);
  check('entregado de un mail desconocido se ignora', (await eventos('email_delivered', `${MARCA}-desconocido`)).length === 0);
  check('entregado no genera alerta', nuevos().filter((f) => /Mail-que-no-lleg/i.test(f)).length === 2);

  // 6) Sin bucles: el rebote de una alerta [URGENTE] se anota pero no vuelve a alertar
  await enviar({ type: 'email.bounced', data: { email_id: `${MARCA}-alerta`, subject: `[URGENTE] Mail que no llegó — ${MARCA}` } });
  await dormir(1200);
  check('el rebote de una alerta no dispara otra alerta', nuevos().filter((f) => /Mail-que-no-lleg/i.test(f)).length === 2);

  // 7) Eventos que no interesan
  const apertura = await enviar({ type: 'email.opened', data: { email_id: `${MARCA}-ap` } });
  check('apertura: 200 y se ignora', apertura.status === 200 && (await eventos('email_opened', `${MARCA}-ap`)).length === 0);
} finally {
  await limpiar();
  await pool.end().catch(() => {});
}
decir(`\n${ok} OK, ${fallas} fallas`);
process.exit(fallas ? 1 : 0);
