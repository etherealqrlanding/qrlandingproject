import 'dotenv/config';
import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().default(4000),
  WEB_ORIGIN: z.string().url().default('http://localhost:5173'),
  // Orígenes adicionales permitidos por CORS (coma-separados). Útil durante la
  // transición a un dominio propio: el front se sirve en el dominio nuevo pero
  // WEB_ORIGIN (usado para redirects/links) puede seguir apuntando al anterior.
  CORS_EXTRA_ORIGINS: z.string().optional(),
  // URL pública donde esta MISMA API responde (no el front). Se usa para armar links
  // que el navegador debe abrir directo contra el backend (ej. el PDF del voucher),
  // a diferencia de WEB_ORIGIN que es para páginas del front. En local, front (5173)
  // y API (4000) son servidores separados sin proxy entre sí, así que no pueden
  // compartir el mismo origin — en producción, si están detrás del mismo dominio con
  // proxy a /api, se puede setear igual a WEB_ORIGIN.
  API_PUBLIC_URL: z.string().url().default('http://localhost:4000'),
  // Host público que recibe el webhook de Mercado Pago (notification_url). Por defecto
  // se usa WEB_ORIGIN, pero en dev local (localhost) MP no puede pegarle ahí — hace falta
  // un túnel (ngrok) o el dominio real, seteado acá aparte.
  WEBHOOK_PUBLIC_URL: z.string().url().optional(),
  DATABASE_URL: z.string().min(1),
  COOKIE_SECRET: z.string().min(8),
  // Mercado Pago
  MP_ACCESS_TOKEN: z.string().min(10),
  MP_PUBLIC_KEY: z.string().min(10).optional(),
  MP_WEBHOOK_SECRET: z.string().min(8).optional(),
  MP_INTEGRATOR_ID: z.string().optional(),
  // Nautt Finance (PIX en reales). Opcional: sin API key el server arranca igual y el
  // checkout con PIX responde un error claro (mismo criterio que las credenciales de emails).
  // Payway (tarjetas, respaldo de Mercado Pago). 'off' = no disponible; 'mock' = simulado SOLO
  // local; 'sandbox' = entorno de pruebas de Payway (no mueve plata); 'live' = cobros reales.
  PAYWAY_MODE: z.enum(['off', 'mock', 'sandbox', 'live']).default('off'),
  PAYWAY_PUBLIC_KEY: z.string().min(10).optional(),
  PAYWAY_PRIVATE_KEY: z.string().min(10).optional(),
  PAYWAY_SITE_ID: z.string().regex(/^\d{4,12}$/).optional(),
  // Plantilla del formulario de pago. La 1 (genérica) es la que Payway acepta para este comercio.
  PAYWAY_TEMPLATE_ID: z.coerce.number().int().positive().default(1),
  // En un servidor con NODE_ENV=production, el modo sandbox exige confirmarlo con 'si': ahí un
  // pago de prueba confirmaría reservas sin cobrar. Solo para develop; nunca en prod.
  PAYWAY_SANDBOX_OK: z.string().optional(),
  NAUTT_API_KEY: z.string().min(10).optional(),
  NAUTT_BASE_URL: z.string().url().default('https://api.nauttfinance.com'),
  // UUIDs de la moneda BRL y del método de pago PIX (mapping conversion) en la cuenta Nautt.
  // Traen los valores de producción por defecto; se pueden sobreescribir por entorno.
  NAUTT_CURRENCY_UUID_BRL: z.string().uuid().default('73f6eb8b-7066-4f1e-948d-8468966fe766'),
  NAUTT_PIX_EXCHANGE_UUID: z.string().uuid().default('c07441b4-4e23-4fc7-b686-be8967b6e2d9'),
  // Autenticación del webhook de Nautt. Dos mecanismos, se acepta con CUALQUIERA:
  //  - NAUTT_WEBHOOK_SECRET: secreto de firma (formato Svix/"Standard Webhooks", prefijo
  //    whsec_) que genera el panel de Nautt al registrar el webhook. Verificamos el HMAC.
  //  - NAUTT_WEBHOOK_TOKEN: secreto compartido que va en la URL (?token=) / header
  //    x-webhook-token, por si se registra la URL sin depender de la firma.
  NAUTT_WEBHOOK_SECRET: z.string().min(8).optional(),
  NAUTT_WEBHOOK_TOKEN: z.string().min(8).optional(),
  // Supabase
  SUPABASE_URL: z.string().url(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(20),
  SUPABASE_ANON_KEY: z.string().min(20).optional(),
  // Emails — opcionales para que el server arranque sin estar configurado todavía.
  // Transporte preferido: SMTP (ej. Gmail) si SMTP_* está configurado; si no, Resend.
  RESEND_API_KEY: z.string().min(10).optional(),
  // Secreto de firma (whsec_…) del webhook de entrega de Resend (rebotes, quejas, entregado). Sin él, el endpoint rechaza todo.
  RESEND_WEBHOOK_SECRET: z.string().min(8).optional(),
  EMAIL_FROM: z.string().default('Tango QR <onboarding@resend.dev>'),
  // A dónde llegan las RESPUESTAS de clientes y vendedores (tangoqr.net, el dominio del remitente,
  // no tiene MX). Respaldo: lo normal es configurarlo desde el panel (Settings → Emails). Si no hay
  // ni panel ni esta variable, se usa el email de admin. Ver emailContactsLogic.ts.
  EMAIL_REPLY_TO: z.string().email().optional(),
  ADMIN_NOTIFICATION_EMAIL: z.string().email().optional(),
  // Avisos push en el celular (PWA). Claves VAPID: se generan una sola vez con `npx web-push generate-vapid-keys`
  // y se cargan (las tres) en cada entorno. Sin ellas los avisos push quedan apagados y el resto de la app anda igual.
  VAPID_PUBLIC_KEY: z.string().min(20).optional(),
  VAPID_PRIVATE_KEY: z.string().min(20).optional(),
  // Quien identifica a este servidor ante los servicios de push: una URL https o un mailto.
  VAPID_SUBJECT: z.string().min(8).default('https://tangoqr.net'),
  // SMTP (Gmail u otro). Para Gmail: host=smtp.gmail.com, port=465, user=tu@gmail.com,
  // pass=contraseña de aplicación (requiere 2FA). EMAIL_FROM debe usar ese mismo gmail.
  SMTP_HOST: z.string().min(1).optional(),
  SMTP_PORT: z.coerce.number().optional(),
  SMTP_USER: z.string().min(1).optional(),
  SMTP_PASS: z.string().min(1).optional(),
  // Modo test de comunicaciones: si está seteada, TODOS los emails (cliente/vendedor/admin)
  // se redirigen acá en vez de a sus destinatarios reales, con el asunto prefijado
  // "[MAIL TESTING]". Se ignora en producción (ver email.ts) para que nunca pueda
  // interceptar por error los emails reales de un cliente.
  TEST_EMAIL_OVERRIDE: z.string().email().optional(),
  // Si es "true" (y TEST_EMAIL_OVERRIDE está seteada), no se envía nada por red: cada email
  // se guarda como archivo .html en api/tmp-test-emails/ para revisar el diseño sin gastar
  // cuota de Resend/SMTP. Se ignora en producción.
  TEST_EMAIL_DRY_RUN: z.string().optional(),
  // ── Asistente IA del admin (Claude Managed Agents). Todo opcional: sin estas variables la
  // API arranca igual y el asistente responde "no configurado". El agente y el entorno se
  // crean una sola vez con `npm --workspace api run asistente:setup`, que imprime sus IDs.
  ANTHROPIC_API_KEY: z.string().min(20).optional(),
  ASSISTANT_AGENT_ID: z.string().min(5).optional(),
  ASSISTANT_ENVIRONMENT_ID: z.string().min(5).optional(),
  // Tope de gasto por conversación (USD, lo hace cumplir la plataforma) y preguntas por admin por día.
  ASSISTANT_SESSION_BUDGET_USD: z.coerce.number().positive().default(3),
  ASSISTANT_DAILY_QUESTIONS: z.coerce.number().int().positive().default(60),
  // Solo para la herramienta de estado del sistema (deploys y errores recientes). Se usa SOLO
  // para lecturas: el código del asistente nunca llama a un endpoint de Render que modifique.
  // Acceso del asistente al CÓDIGO (solo lectura): se monta el repo en cada conversación para que
  // explique la funcionalidad real. Token fine-grained con SOLO "Contents: Read" de este repo; nunca
  // entra al contenedor del agente (lo inyecta un proxy de Anthropic). Rama = la desplegada.
  ASSISTANT_GITHUB_TOKEN: z.string().min(20).optional(),
  ASSISTANT_REPO_URL: z.string().url().default('https://github.com/etherealqrlanding/qrlandingproject'),
  ASSISTANT_REPO_BRANCH: z.string().min(1).default('develop'),
  // Botón "Subir a Trello" de los tickets del asistente. Sin las tres variables el botón no aparece.
  // El token alcanza todos los tableros de su cuenta: conviene una cuenta invitada solo a ese tablero.
  TRELLO_API_KEY: z.string().min(10).optional(),
  TRELLO_TOKEN: z.string().min(10).optional(),
  TRELLO_LIST_ID: z.string().min(10).optional(),
  RENDER_API_KEY: z.string().min(10).optional(),
  RENDER_API_SERVICE_ID: z.string().optional(),
}).superRefine((data, ctx) => {
  // En producción, sin este secreto la verificación de firma del webhook de MP queda
  // deshabilitada para siempre y en silencio (ver checkout.ts) — mejor que el server
  // ni arranque a que quede así sin que nadie se entere.
  const isPlaceholder = data.MP_WEBHOOK_SECRET === 'change-me-when-configured-in-mp-panel';
  if (data.NODE_ENV === 'production' && (!data.MP_WEBHOOK_SECRET || isPlaceholder)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['MP_WEBHOOK_SECRET'],
      message: 'MP_WEBHOOK_SECRET es obligatorio en producción (configuralo con el secreto real del panel de Mercado Pago) para poder verificar la firma del webhook.',
    });
  }
  if (data.NODE_ENV === 'production' && data.PAYWAY_MODE === 'mock') {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['PAYWAY_MODE'],
      message: 'PAYWAY_MODE=mock es solo para desarrollo local: en producción simularía pagos aprobados sin cobrar.',
    });
  }
  if (data.NODE_ENV === 'production' && data.PAYWAY_MODE === 'sandbox' && data.PAYWAY_SANDBOX_OK !== 'si') {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['PAYWAY_MODE'],
      message: 'PAYWAY_MODE=sandbox en un servidor de producción confirmaría reservas con pagos de prueba. Si es el entorno develop, agregá PAYWAY_SANDBOX_OK=si.',
    });
  }
  if ((data.PAYWAY_MODE === 'sandbox' || data.PAYWAY_MODE === 'live')
      && !(data.PAYWAY_PUBLIC_KEY && data.PAYWAY_PRIVATE_KEY && data.PAYWAY_SITE_ID)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['PAYWAY_MODE'],
      message: 'Para cobrar por Payway hacen falta PAYWAY_PUBLIC_KEY, PAYWAY_PRIVATE_KEY y PAYWAY_SITE_ID.',
    });
  }
  // Si PIX está activo (hay API key de Nautt), en producción exigimos AL MENOS un mecanismo
  // de autenticación del webhook (firma o token): sin ninguno quedaría abierto. El pago igual
  // se re-consulta a Nautt, pero es una defensa barata que no queremos perder por olvido.
  if (data.NODE_ENV === 'production' && data.NAUTT_API_KEY && !data.NAUTT_WEBHOOK_SECRET && !data.NAUTT_WEBHOOK_TOKEN) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['NAUTT_WEBHOOK_SECRET'],
      message: 'En producción con PIX activo (NAUTT_API_KEY seteada) hace falta NAUTT_WEBHOOK_SECRET o NAUTT_WEBHOOK_TOKEN para autenticar el webhook de Nautt.',
    });
  }
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  console.error('❌ Invalid environment variables:', parsed.error.flatten().fieldErrors);
  process.exit(1);
}

export const config = parsed.data;
