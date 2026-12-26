import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import type { Request } from 'express';
import { clientIp } from '../trustProxy.js';

// Cada límite cuenta por cliente real (CF-Connecting-IP de Cloudflare; ver trustProxy.ts), no por el
// nodo de Cloudflare ni de Render. ipKeyGenerator agrupa IPv6 por subred, como pide la librería.
const claveCliente = (req: Request) => ipKeyGenerator(clientIp(req.headers, req.ip));

// Rate limiting para endpoints públicos sensibles. Objetivo: que un código de vendedor
// filtrado (o un bot) no pueda floodear la creación de órdenes ni el recupero de contraseña.

const jsonMessage = (error: string) => ({ error });

// Creación de reservas (preferences / cash). Un cliente legítimo crea 1-2 órdenes;
// 30 por 15 min por IP es holgado y corta cualquier abuso.
export const checkoutLimiter = rateLimit({
  keyGenerator: claveCliente,
  windowMs: 15 * 60_000,
  limit: 30,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: jsonMessage('Demasiadas solicitudes. Esperá unos minutos e intentá de nuevo.'),
});

// Endpoints de autenticación (ej. recupero de contraseña): más estricto para frenar
// enumeración de emails / fuerza bruta.
export const authLimiter = rateLimit({
  keyGenerator: claveCliente,
  windowMs: 15 * 60_000,
  limit: 8,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: jsonMessage('Demasiados intentos. Esperá unos minutos e intentá de nuevo.'),
});

// Acciones del portal de vendedores que validan un PIN corto (4-6 dígitos, 10.000-
// 1.000.000 combinaciones) contra seller_members/admin_pin_hash: cobrar, modificar,
// cancelar, asignar, gestionar el equipo, etc. Sin límite, alguien con la sesión del
// vendedor (que es compartida, no personal) podría probar el rango completo de PINs
// de fuerza bruta en minutos. 30 por 15 min por IP frena eso (10.000 combos tardarían
// ~80 hs) sin trabarle el uso normal a un mostrador con varias personas operando
// seguido desde la misma conexión.
export const pinLimiter = rateLimit({
  keyGenerator: claveCliente,
  windowMs: 15 * 60_000,
  limit: 30,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: jsonMessage('Demasiados intentos. Esperá unos minutos e intentá de nuevo.'),
});

// Traducción de alias a recomendador (cada vez que alguien abre tangoqr.net/foco.toro). Es una consulta liviana que
// hace el cliente al escanear un QR: 120 por 15 min por IP es holgado y corta el barrido de alias (hay ~21 mil).
export const refLimiter = rateLimit({
  keyGenerator: claveCliente,
  windowMs: 15 * 60_000,
  limit: 120,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: jsonMessage('Demasiadas solicitudes. Esperá unos minutos e intentá de nuevo.'),
});

// Contador de escaneos del QR: suma uno por visita. Límite propio (no comparte el de los alias) y holgado, porque los
// turistas de un hotel salen todos por la misma conexión; corta a quien quiera inflar el número.
export const scanLimiter = rateLimit({
  keyGenerator: claveCliente,
  windowMs: 15 * 60_000,
  limit: 60,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: jsonMessage('Demasiadas solicitudes. Esperá unos minutos e intentá de nuevo.'),
});

// Webhook de Mercado Pago: es un endpoint público sin auth (lo llama MP, identificado
// solo por firma opcional), así que cualquiera puede pegarle igual que a cualquier otra
// ruta pública. Antes quedaba exento a propósito asumiendo que "solo MP lo llama", pero
// nada lo garantiza — cada request dispara un INSERT en payment_events y, si trae un
// payment_id, una llamada saliente a la API de MP. El límite es generoso a propósito
// para no arriesgarse a frenar reintentos legítimos de MP en un pico de tráfico real.
export const webhookLimiter = rateLimit({
  keyGenerator: claveCliente,
  windowMs: 60_000,
  limit: 60,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: jsonMessage('Demasiadas solicitudes.'),
});
