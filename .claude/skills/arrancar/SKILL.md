---
name: arrancar
description: Poner el proyecto en marcha en una compu (primera vez o cuando algo dejó de funcionar) y cargar o cambiar las claves compartidas. Diagnostica, arregla lo que se puede, guía al dev en lo que solo puede hacer él y levanta la app. Usar cuando el dev recién clonó el repo, dice "cómo lo corro", "no me levanta", "no conecta el MCP" o "cambiaron las claves".
---

# Poner en marcha Tango QR

Guiá al dev paso a paso, en español y en lenguaje simple. Hacé vos todo lo que se pueda y pedile solo
lo que depende de él. Un paso por vez.

## Reglas

- **Nunca leas ni muestres el contenido de un `.env`** ni del archivo de variables, y no le pidas que
  pegue claves en el chat: solo la **ruta** del archivo. Si pega una, avisale que conviene cambiarla.
- En la compu se usa **solo la base local** y el inicio de sesión simulado. Nunca develop ni prod.
- No pises configuración existente sin preguntar (`--actualizar` solo si cambiaron las claves).

## 1. Diagnosticar

```bash
node .claude/scripts/diagnostico-dev.mjs
```

Si `node` no se encuentra, buscá el de nvm (`~/.nvm/versions/node/v22*/bin`) o pedile que instale
Node 22. Mostrale un resumen corto: qué está bien y qué falta. `✗` es imprescindible; `⚠️` limita algo.

## 2. Arreglar, en este orden

1. **Dependencias:** `npm install`.
2. **Claves y variables:** preguntá dónde guardó el archivo `tangoqr-variables.env` (se lo pasa su
   compañero por un gestor de contraseñas; tiene que estar fuera del repo) y corré
   `node .claude/scripts/configurar-dev.mjs <ruta>`. Sin el archivo se puede correr sin ruta: la app
   anda en local, pero sin GitHub, asistente ni Trello.
3. **Base local:** `npm run db:up` (necesita Docker abierto; si no lo tiene, pedile que lo instale o
   que use un Postgres local y ajuste `DATABASE_URL`). Después `npm run db:migrate` y `npm run db:seed`.
4. **Servicios** (cada uno en segundo plano): `npm run dev:auth`, `npm run dev:api`, `npm run dev:web`.
5. **Primer admin** (con `dev:auth` corriendo), solo para su compu:
   `npm run admin:bootstrap -- --email dev@local.test --password <una de prueba> --name "Dev" --role super_admin`.
   La contraseña es de juguete, vale solo en local: proponele una y confirmala.

## 3. Conexiones MCP (lo hace él)

- Al abrir Claude Code en la carpeta tiene que **aprobar** las conexiones de `.mcp.json`
  (Trello, Supabase, Render).
- Después, `/mcp` → **Authenticate** en cada una, con una cuenta que tenga acceso (tablero BACKLOG de
  Trello, organización de Supabase, espacio de trabajo de Render). Supabase queda en solo lectura.
- GitHub lo conecta el paso 2 con el token compartido; no pide inicio de sesión.
- Las herramientas aparecen recién al **recargar** Claude Code.

## 4. Comprobar

Volvé a correr el diagnóstico hasta que no quede ningún `✗`. Después confirmá que la API responde en
`/health` y decile la dirección de la web y cómo entrar al panel (`/admin`, con el usuario local). Si
Trello quedó conectado, probá traer un ticket con `/ticket`. Cerrá con lo que quedó pendiente y para
qué sirve cada cosa que falte.

## Cambiaron las claves

Quien las cambia actualiza el archivo `tangoqr-variables.env` y se lo pasa al otro. En cada compu:

```bash
node .claude/scripts/configurar-dev.mjs <ruta> --actualizar
```

Reiniciar la API y recargar Claude Code. ⚠️ Recordale que **develop y prod usan sus propias variables
en Render**: si cambió la clave de Anthropic, la de Trello o el token del asistente, también hay que
actualizarlas ahí, o el panel deja de funcionar.

## Para tener en cuenta

⚠️ El `MP_ACCESS_TOKEN` compartido es el **real** (decisión del negocio): avisale al dev, antes de
probar pagos con tarjeta, que cobran plata de verdad; montos chicos y reintegrar desde el panel local.

El asistente del panel en local usa el mismo agente que develop: `asistente:setup` cambia también el de
tangoqr-dev. Avisar antes de correrlo.
