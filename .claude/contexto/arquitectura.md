# Mapa técnico

Monorepo con npm workspaces (`apps/*`, `api`). Node 22, TypeScript en todo el repo.

## API (`api/`) — Express + pg + zod

```text
src/index.ts          arranque: helmet, CORS, morgan (redacta ?token=), routers, jobs
src/config.ts         variables de entorno validadas con zod (+ reglas de prod en superRefine)
src/routes/
  catalog.ts          catálogo público
  checkout.ts         checkout MP / PIX / Payway + webhooks + sync de respaldo (archivo grande)
  action.ts           links de acción por email
  admin/*             panel interno (requireAdmin + requireRole)
  seller/*            portal del vendedor (requireSeller; equipo → requireTeamEnabled)
src/repos/            acceso a datos (SQL a mano). orders.ts concentra la creación de órdenes
src/assistant/        asistente IA del admin (Managed Agents): tools.ts (consultas de solo lectura),
                      readOnly.ts (transacción READ ONLY), session.ts (turno + stream), assistantLogic.ts (puro)
src/services/         lógica de negocio, integraciones y jobs
  *Logic.ts y otros puros (sin DB ni config, todos con tests en tests/):
    bookingTotalsLogic   totales de una reserva nueva (usado por checkout, portal y admin)
    commissionRule       % de comisión        orderCommission   neto en efectivo al modificar
    exchangeRateLogic    dólar con/sin markup paymentTransitionLogic  qué evento cambia una orden
    refundLogic          plan e idempotencia  orderIncrease / orderReduction  ampliar y reducir
    webhookSignature     firmas MP y Nautt    operatingDayLogic / bookingWindowLogic  fechas vendibles
    emailRetry / emailContactsLogic           paymentMethodsLogic  interruptores de medios de pago
    orderChangeLogic     show ya pasado, hotel obligatorio, devolución en efectivo al reducir
    transferZoneLogic    zona según el hotel (registro en memoria que carga services/hotels.ts desde la tabla `hotels`; hotelsList.ts es solo la semilla)
    hotelsLogic          validación de hoteles y zonas (admin → Hoteles, GET /api/hotels público)
  commission.ts       lee la base y aplica commissionRule    mercadopago.ts / nautt.ts / payway.ts
  email.ts            Resend o SMTP + modo test     voucherPdf.ts  PDF con pdfkit
  expire*/autoArchive*/exchangeRateSync  jobs con setInterval dentro del mismo proceso
  sseNotifier.ts      notificaciones en vivo a admin y vendedores (SSE, token por query)
migrations/NNN_*.sql  aplicadas en orden alfabético por src/migrate.ts y registradas en schema_migrations
src/scripts/          imports y seeds puntuales de casas y menús, bootstrap de admin, emails de prueba
tests/*.test.ts       node:test vía tsx (lógica pura)
scripts/banco/        pasarelas imitadas (MP, Payway, PIX, login) y bloqueo de red del banco de pagos
                      navegador-flujos.mts: reservas y modificaciones en navegador, todo imitado
scripts/escenarios/   escenarios de integración contra la base LOCAL (pagos, modificaciones,
                      cupos-liquidaciones, barridos, auth-equipo, auditoria-congruencia: que web,
                      servidor y modificaciones den lo mismo): crean y borran sus datos
```

`videos/` (fuera de los workspaces: Render no lo instala): taller de **videos tutoriales** del portal. Graba la app real
(base local, todo imitado, sin internet ni cobros), pone voz de ElevenLabs, subtítulos y tarjetas de información, y deja
mp4 en `videos/salida/` (no se versiona). Guía de estilo y comandos: `videos/ESTILO.md`. Los videos que ve el recomendador
viven en `apps/web/public/guia/` (sección **Guía**, `lib/guideVideos.ts`, filtrados por las funciones de cada cuenta).

Raíz: `scripts/solidez.mjs` + `scripts/solidez/` (índice de solidez 0–100, registros de riesgos y
áreas críticas, historial por commit). Ver `/solidez`.

## Web (`apps/web/`) — React 18 + Vite + Tailwind + react-i18next

```text
src/pages/            landing pública (Home, ProductPage, checkout returns, PIX…)
src/pages/admin/      panel interno         src/pages/seller/  portal del vendedor
src/lib/              clientes de API (api.ts, adminApi.ts, sellerApi.ts) y lógica pura testeable
src/i18n/             traducciones
tests/                node:test (lógica pura de lib/)
```

## Integraciones

| Servicio | Uso | Variables |
|---|---|---|
| Supabase | Postgres en prod + Auth (admins y vendedores) | `DATABASE_URL`, `SUPABASE_*` |
| Mercado Pago | tarjeta (ARS) + webhook firmado | `MP_*` |
| Nautt Finance | PIX (BRL) + webhook (firma Svix o token) | `NAUTT_*` |
| Payway | tarjeta (respaldo de MP o principal): checkout alojado, confirmación por consulta (`payway.ts`, `paywayLogic.ts`) | `PAYWAY_MODE`, `PAYWAY_PUBLIC_KEY`, `PAYWAY_PRIVATE_KEY`, `PAYWAY_SITE_ID`, `PAYWAY_TEMPLATE_ID`, `PAYWAY_SANDBOX_OK` |
| Resend / SMTP | emails transaccionales (remitente `@tangoqr.net`: DKIM/SPF/DMARC ok, **sin MX**). El **email de admin y el reply-to se configuran en el panel** (Settings → Emails, setting `email_contacts`); las variables de entorno son solo respaldo (ver `emailContactsLogic.ts`). Reintenta fallas transitorias. **Webhook de entrega** `POST /api/webhooks/resend` (firma Svix; rebotes, quejas, entregado, demora; `emailWebhook.ts`) | `RESEND_API_KEY`, `RESEND_WEBHOOK_SECRET`, `SMTP_*`, `EMAIL_FROM`, `ADMIN_NOTIFICATION_EMAIL`/`EMAIL_REPLY_TO` (respaldo) |
| dolarapi.com | dólar oficial | — |
| Anthropic (Claude Managed Agents) | asistente IA del panel (beta). Agente y entorno creados con `asistente:setup`; uno por entorno | `ANTHROPIC_API_KEY`, `ASSISTANT_AGENT_ID`, `ASSISTANT_ENVIRONMENT_ID` (opcionales: sin ellas el asistente no aparece); `ASSISTANT_GITHUB_TOKEN` + `ASSISTANT_REPO_BRANCH` para que lea el código |
| Web Push (PWA) | avisos al celular del recomendador y del admin (`web-push`, claves VAPID propias; sin costo). Suscripciones por dispositivo en `push_subscriptions` (migr. 083) y preferencias por cuenta (tipos de aviso y "no molestar") en `push_preferences` (migr. 085; lógica pura en `pushPreferencesLogic.ts`). Sin las claves quedan apagados | `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` (opcional). Generarlas una vez con `npx web-push generate-vapid-keys` y cargarlas en cada entorno |
| Trello | tickets del asistente: botón "Subir a Trello" (crea tarjetas en una lista) y lectura de ese tablero | `TRELLO_API_KEY`, `TRELLO_TOKEN`, `TRELLO_LIST_ID` (opcionales) |
| Render | hosting de API y web, deploy desde GitHub (ver Entornos). MCP en solo lectura | — |

**Agentes del asistente** (uno por entorno; los IDs no son secretos). Si cambia su conocimiento o sus
herramientas, correr `asistente:setup` para **los dos**: develop (y local)
`agent_018595221ti54NQtyrs6sMh8` / `env_015hiGXcw9Dw4qi5hFyBfLga`; producción (`ASSISTANT_LABEL=prod`,
lee `main`) `agent_013KPdn3nGAQu7gzw1zqHFN8` / `env_013AfyBvAkeiXE8rwREWr4ma`.

En local, `npm run dev:auth` (`scripts/dev/mock-auth.mjs`) simula el inicio de sesión de Supabase, así
no hace falta ninguna clave de la nube (ver `/arrancar`). Los webhooks necesitan un túnel público (ngrok, Cloudflare Tunnel u otro). Su URL va en
`WEBHOOK_PUBLIC_URL`.

## Entornos

Relevado del dashboard de Render con el MCP el 2026-11-27. El repo no tiene `render.yaml`: la
config vive en el dashboard (workspace `tea-d884q337uimc73b4fs3g`, región Ohio).

| Entorno | Rama | API (Render web service) | Web (Render static site) | Base |
|---|---|---|---|---|
| Local | cualquiera | `npm run dev:api` | `npm run dev:web` | Docker (`api/.env`) |
| Develop | `develop` | `ethereal-api-develop` · `srv-d9kd21ajobas738heg6g` · ethereal-api-develop.onrender.com | **`tangoqr-dev` · `srv-dc4vunff3r2c73d04ep0` · tangoqr-dev.onrender.com** (la vieja `ethereal-web-develop` · `srv-d9kd13tbedkc739hfh5g` queda hasta borrarla) | Supabase `ethereal-develop` · `gnthwawjulqdnyrnfuzq` (us-east-1) |
| Prod | `main` | `ethereal-api` · `srv-d88538l7vvec738fakq0` · ethereal-api-dsk7.onrender.com | `ticketstangoshow` · `srv-d8853cgjs32c73eovd5g` · ethereal-web.onrender.com | Supabase `bpymiyknouduzhqlheco` (us-east-1, PG 17) |

Historia (2026-11-27): develop apuntaba a un Supabase de otra cuenta (`vjiimq…`, ca-central-1)
que fue **borrado**. Por eso develop no arrancaba desde el 27/10. Se creó `ethereal-develop` en la
misma organización que prod, con las migraciones, el catálogo del repo
(`sembrar-develop.sh catalogo`), las fotos, logos y videos copiados desde la API pública de prod
(`sembrar-develop.sh imagenes` → `copy-images-from-prod.ts`, no toca la base de prod) y un super_admin, y se apuntaron a él las 6 variables de Supabase
de los dos servicios de develop. Develop y prod **nunca** compartieron base.

⚠️ **`MP_ACCESS_TOKEN` de develop es el de producción (APP_USR), a propósito**: por decisión de Agus
(2026-11-28) en develop se prueba con tarjetas reales. Montos chicos y reintegrar después. Los cobros
de develop son plata real y aparecen en la cuenta de MP de prod.

- Los 4 servicios tienen **auto-deploy en cada commit** de su rama. Un push a `main` es un deploy a prod.
- Build de la API: `npm install --include=dev && npm run build:api`. Build de la web: `npm install && npm run build:web`.
- Start de la API: **`node api/dist/migrate.js && node api/dist/index.js`**. **Render aplica las
  migraciones pendientes solo, al arrancar**, tanto en develop como en prod. Si una migración falla,
  el proceso sale con 1 y el deploy queda `update_failed`, pero la versión anterior sigue sirviendo.
  Por eso el migrador **también corre en cada arranque en frío** (no aplica nada si está al día).
- Las static sites necesitan la regla **rewrite `/*` → `/index.html`** (SPA con `BrowserRouter`).
  Sin ella, entrar directo a `/admin` o a `/p/…` da 404. Prod y `tangoqr-dev` la tienen; la vieja
  `ethereal-web-develop` no la tenía.
- La URL `*.onrender.com` queda fija al crear el servicio: renombrarlo **no** la cambia (por eso la
  web de prod se llama `ticketstangoshow` pero responde en `ethereal-web.onrender.com`).
- La API de develop tiene `WEB_ORIGIN=https://tangoqr-dev.onrender.com` y, durante la transición,
  `CORS_EXTRA_ORIGINS` con la URL vieja.
- Health check: `/health`. 1 instancia, **plan free** en las dos APIs (ver Trampas).
- Logs y eventos de Render duran 30 días. Si un deploy falla, hay que mirar los logs ese mismo mes.

`main` y `develop` tienen que quedar idénticas (flujo provisorio, ver `/subir`).

## Trampas conocidas

- **El typecheck no valida SQL.** Una columna mal escrita o un `FILTER` roto recién falla al
  ejecutarse. Si cambiaste una consulta, corré el escenario que la ejecuta (`api/scripts/escenarios/`)
  o la consulta misma contra la base local antes de subir.
- **Plan free: la API de prod se duerme.** Los jobs corren con `setInterval` dentro del proceso
  web, así que dormida no caduca órdenes en efectivo (12 h), no purga holds ni sincroniza el dólar.
  Medido: 18 arranques en frío en 7 días (21–27/11/2026), con huecos de hasta ~12 h. El primer
  cliente o webhook después de una siesta espera el arranque (~1 min). Si algún día hay más de una
  instancia, los jobs corren duplicados: todo job tiene que ser idempotente.
- **Supabase free pausa proyectos sin uso (~7 días).** Si develop no arranca o el migrador no
  conecta, revisá primero si `ethereal-develop` está pausado (MCP de Supabase: `get_project`).
- **RLS en Supabase:** la clave `anon` es pública (viaja en el front). Hasta la migración 071,
  las 23 tablas de `public` estaban expuestas a lectura y escritura por la API REST de Supabase.
  Desde la 071, todas tienen RLS **sin políticas**: `anon` y `authenticated` quedan sin acceso, y la
  API (dueña de las tablas, por `pg`) y `service_role` no se ven afectadas. **Nunca** agregues
  políticas que abran tablas a `anon`: la app no usa esa API para datos.
- La caché de tokens en `requireAdmin` y `requireSeller` dura 60 s: si se desactiva un usuario,
  tarda hasta 1 minuto en aplicarse.
- `ALTER TYPE … ADD VALUE` corre dentro de la transacción del migrador. El valor nuevo **no** se
  puede usar en la misma migración.
- Hay dos migraciones `067_*`. El orden alfabético las resuelve, pero no se debe repetir un número.
