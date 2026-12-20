import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import { config } from './config.js';
import { healthRouter } from './routes/health.js';
import { catalogRouter } from './routes/catalog.js';
import { checkoutRouter } from './routes/checkout.js';
import { adminRouter } from './routes/admin/index.js';
import { sellerRouter } from './routes/seller/index.js';
import { actionRouter } from './routes/action.js';
import { startExpiryJob } from './services/expireOrders.js';
import { startHoldSweepJob } from './services/expireHolds.js';
import { startAutoArchiveJob } from './services/autoArchiveOrders.js';
import { startHotelsRefreshJob } from './services/hotels.js';
import { startExchangeRateSyncJob } from './services/exchangeRateSync.js';
import { AvailabilityError } from './repos/availability.js';
import { PendingAddonError } from './repos/addons.js';
import { RescheduleError } from './repos/reschedule.js';
import { emailWebhookRouter } from './routes/emailWebhook.js';
import { pushPublicRouter } from './routes/push.js';
import { TRUST_PROXY } from './trustProxy.js';

const app = express();

// IP real del cliente detrás del proxy de Render (ver trustProxy.ts).
if (config.NODE_ENV === 'production') {
  app.set('trust proxy', TRUST_PROXY);
}

app.use(helmet());

// CORS: en producción exigimos el origin configurado (WEB_ORIGIN). En desarrollo
// aceptamos cualquier localhost/127.0.0.1 sin importar el puerto, porque Vite cambia
// de puerto (5174, 5175…) si el 5173 está ocupado y eso rompía el login por CORS.
const allowedOrigins = new Set([
  config.WEB_ORIGIN,
  ...(config.CORS_EXTRA_ORIGINS?.split(',').map((o) => o.trim()).filter(Boolean) ?? []),
]);
const isDevLocalhost = (origin: string) =>
  config.NODE_ENV !== 'production' && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);

app.use(
  cors({
    origin: (origin, callback) => {
      // Sin origin (curl, healthchecks, server-to-server) → permitir.
      if (!origin || allowedOrigins.has(origin) || isDevLocalhost(origin)) {
        return callback(null, true);
      }
      callback(new Error(`Origin no permitido por CORS: ${origin}`));
    },
    credentials: true,
  }),
);
// Guardamos el body crudo (rawBody) además del parseado: la verificación de la firma del
// webhook de Nautt (HMAC sobre el payload exacto) necesita los bytes originales, no el
// JSON re-serializado. Overhead nulo (el buffer ya está en memoria durante el parseo).
app.use(express.json({
  verify: (req, _res, buf) => { (req as express.Request & { rawBody?: Buffer }).rawBody = buf; },
}));

// El SSE de admin/vendedor recibe el JWT de sesión por query string (?token=...) porque
// EventSource no puede mandar headers custom — es el mismo Bearer token que se usa para
// el resto de la API. Sin esto, morgan lo escribiría entero en los logs de acceso cada
// vez que alguien abre el panel, dejándolo disponible para cualquiera con acceso a esos
// logs. Se redacta acá, a nivel del token :url, para cubrir cualquier ruta futura que
// reciba algo sensible por query string, no solo el SSE de hoy.
morgan.token('url', (req: express.Request) => (req.originalUrl ?? req.url ?? '').replace(/([?&]token=)[^&]+/i, '$1[REDACTED]'));
app.use(morgan(config.NODE_ENV === 'production' ? 'combined' : 'dev'));

app.use('/health', healthRouter);
app.use('/api', catalogRouter);
app.use('/api/checkout', checkoutRouter);
app.use('/api/admin', adminRouter);
app.use('/api/push', pushPublicRouter);
app.use('/api/seller', sellerRouter);
app.use('/api/action', actionRouter);
app.use('/api/webhooks', emailWebhookRouter);

app.use((_req, res) => {
  res.status(404).json({ error: 'Not found' });
});

app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  // Cupo agotado detectado dentro de la transacción (guarda anti-sobreventa) → 409.
  if (err instanceof AvailabilityError) {
    return res.status(409).json({ error: err.message, reason: err.reason });
  }
  // Ampliación pendiente de cobro: no se puede volver a modificar la reserva → 409.
  if (err instanceof PendingAddonError) {
    return res.status(409).json({ error: err.message });
  }
  if (err instanceof RescheduleError) {
    return res.status(err.status).json({ error: err.message });
  }
  console.error('Unhandled error:', err);
  res.status(500).json({ error: 'Internal server error' });
});

app.listen(config.PORT, () => {
  console.log(`🎭 Tango QR API listening on http://localhost:${config.PORT}`);
  console.log(`   Environment: ${config.NODE_ENV}`);
  // Nunca imprimir el token (ni un pedazo): los logs de Render quedan guardados y los ve cualquiera
  // con acceso al servicio. Alcanza con saber si está cargado y si es de prueba o productivo.
  const mpToken = config.MP_ACCESS_TOKEN;
  console.log(`   Mercado Pago: ${mpToken ? (mpToken.startsWith('TEST-') ? 'configurado (TEST)' : 'configurado') : 'sin token'}`);
  console.log(`   Resend: ${config.RESEND_API_KEY ? 'enabled (' + config.EMAIL_FROM + ')' : 'disabled'}`);
  // Caducidad automática de reservas en efectivo no cobradas (>12h).
  startExpiryJob();
  // Reconciliación + purga de checkout_holds (cupo congelado del checkout público MP/PIX).
  startHoldSweepJob();
  // Auto-archivado de órdenes canceladas/reintegradas/caducadas/fallidas tras N días.
  startAutoArchiveJob();
  // Sync automático del tipo de cambio USD→ARS desde dolarapi.com (solo si el modo es "auto").
  startExchangeRateSyncJob();
  // Lista de hoteles de retiro (editable desde el admin) en la memoria del servidor.
  startHotelsRefreshJob();
});
