# Primer uso en una compu nueva

Claude Code te guía. (Quien te invita sigue `/sumar-dev`.)

## Antes de empezar

- **Aceptá las invitaciones** de GitHub y del tablero **BACKLOG** de Trello (y de Supabase o Render, si
  te las mandaron).
- **Instalá:** VS Code con la extensión **Claude Code** (entrá con tu cuenta de Claude), **Node 22** y
  **Docker Desktop**.
- Guardá en tu **Escritorio** el archivo **`tangoqr-variables.env`** que te pasa tu compañero por un
  gestor de contraseñas. No lo subas ni lo mandes a nadie, y no pegues claves en el chat de Claude.

## Pasos

1. En VS Code, **Clone Git Repository** →
   `https://github.com/etherealqrlanding/qrlandingproject.git`. Te pide entrar a GitHub en el
   navegador. Abrí la carpeta, confiá en ella y **aprobá las conexiones** que propone.
2. En el chat de Claude escribí **`/arrancar`**. Encuentra el archivo en tu Escritorio, instala,
   configura, prepara la base local, levanta la app y te avisa qué falta.
3. Cuando te lo pida, escribí **`/mcp`** y tocá **Authenticate** en Trello (y en Supabase y Render si
   tenés acceso). Autorizás en el navegador y recargás Claude.

Cuando todo ande, podés sacar el archivo del Escritorio (las claves ya quedaron cargadas en tu compu) y
guardarlo en el gestor de contraseñas.

## Si cambian las claves

Dejá el archivo nuevo en el Escritorio y decile a Claude `/arrancar cambiaron las claves`.

## Para tener en cuenta

- **Las claves son compartidas.** Lo que hagas en GitHub y lo que gaste el asistente figura en las
  mismas cuentas. Si se pierde una compu, hay que cambiarlas para todos.
- ⚠️ **Mercado Pago es el real**, también en tu compu: un pago con tarjeta de prueba cobra plata de
  verdad. Usá montos chicos y **reintegralo desde tu panel local** antes de borrar la base (ahí está
  registrado el pago). Los avisos de Mercado Pago no llegan a tu compu sin un túnel.
- En tu compu todo corre contra una base local y un inicio de sesión simulado. Producción no se toca, y
  el código solo se sube con `/subir` (reglas en `CLAUDE.md`).
