// Avisos push: clave pública, y alta/baja/consulta de la suscripción del dispositivo (recomendador y admin).
import { Router } from 'express';
import { z } from 'zod';
import { getPreferences, hasSubscription, publicKey, pushTest, removeSubscription, savePreferences, saveSubscription } from '../services/push.js';
import { parseSubscription } from '../services/pushLogic.js';

const subscribeSchema = z.object({ subscription: z.unknown() });
const endpointSchema = z.object({ endpoint: z.string().min(10).max(2000) });

type Who = { kind: 'seller'; sellerId: number } | { kind: 'admin'; adminId: string };

function buildRouter(whoOf: (req: Parameters<Parameters<Router['get']>[1]>[0]) => Who | null): Router {
  const router = Router();

  router.post('/subscribe', async (req, res, next) => {
    try {
      const who = whoOf(req);
      if (!who) return res.status(401).json({ error: 'Not authenticated' });
      if (!publicKey()) return res.status(503).json({ error: 'Los avisos en el celular todavía no están habilitados.' });
      const parsed = subscribeSchema.safeParse(req.body);
      const sub = parsed.success ? parseSubscription(parsed.data.subscription) : null;
      if (!sub) return res.status(400).json({ error: 'No se pudo registrar este dispositivo. Probá de nuevo.' });
      await saveSubscription(who, sub, req.get('user-agent') ?? null);
      res.json({ data: { ok: true } });
    } catch (err) { next(err); }
  });

  router.post('/unsubscribe', async (req, res, next) => {
    try {
      const who = whoOf(req);
      if (!who) return res.status(401).json({ error: 'Not authenticated' });
      const parsed = endpointSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ error: 'Invalid input' });
      await removeSubscription(who, parsed.data.endpoint);
      res.json({ data: { ok: true } });
    } catch (err) { next(err); }
  });

  // Aviso de prueba a los dispositivos de la cuenta (uno cada 10 segundos por cuenta, para que no se use de metralleta).
  const ultimaPrueba = new Map<string, number>();
  router.post('/test', async (req, res, next) => {
    try {
      const who = whoOf(req);
      if (!who) return res.status(401).json({ error: 'Not authenticated' });
      const clave = who.kind === 'seller' ? `s${who.sellerId}` : `a${who.adminId}`;
      const ahora = Date.now();
      if (ahora - (ultimaPrueba.get(clave) ?? 0) < 10_000) {
        return res.status(429).json({ error: 'Esperá unos segundos antes de mandar otra prueba.' });
      }
      ultimaPrueba.set(clave, ahora);
      res.json({ data: { sent: await pushTest(who) } });
    } catch (err) { next(err); }
  });

  // Preferencias de la cuenta: qué avisos recibe y el horario de "no molestar".
  router.get('/preferences', async (req, res, next) => {
    try {
      const who = whoOf(req);
      if (!who) return res.status(401).json({ error: 'Not authenticated' });
      res.json({ data: await getPreferences(who) });
    } catch (err) { next(err); }
  });

  router.put('/preferences', async (req, res, next) => {
    try {
      const who = whoOf(req);
      if (!who) return res.status(401).json({ error: 'Not authenticated' });
      const saved = await savePreferences(who, req.body);
      if (!saved) return res.status(400).json({ error: 'Las preferencias no son válidas. Revisá los horarios.' });
      res.json({ data: { preferences: saved } });
    } catch (err) { next(err); }
  });

  // ¿Este dispositivo ya está suscripto a esta cuenta? (GET: no cuenta contra el freno de PIN del portal).
  router.get('/check', async (req, res, next) => {
    try {
      const who = whoOf(req);
      if (!who) return res.status(401).json({ error: 'Not authenticated' });
      const parsed = endpointSchema.safeParse({ endpoint: req.query.endpoint });
      if (!parsed.success) return res.json({ data: { subscribed: false } });
      res.json({ data: { subscribed: await hasSubscription(who, parsed.data.endpoint) } });
    } catch (err) { next(err); }
  });

  return router;
}

export const sellerPushRouter = buildRouter((req) => (req.seller ? { kind: 'seller', sellerId: req.seller.sellerId } : null));
export const adminPushRouter = buildRouter((req) => (req.admin ? { kind: 'admin', adminId: req.admin.id } : null));

// Pública: la clave que el navegador necesita para suscribirse (no es un secreto).
export const pushPublicRouter = Router();
pushPublicRouter.get('/public-key', (_req, res) => {
  const key = publicKey();
  res.json({ data: { enabled: key != null, key } });
});
