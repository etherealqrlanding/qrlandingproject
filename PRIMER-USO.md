# Primer uso en una compu nueva

Claude Code te guía. Vos hacés tres cosas.

## Antes de empezar

- **Instalado:** Claude Code (en VS Code o en la terminal), Node 22 y Docker.
- **Accesos:** invitación al repo de GitHub, al tablero **BACKLOG** de Trello, a la organización de
  Supabase y al espacio de trabajo de Render.
- El archivo **`tangoqr-variables.env`**, que te pasa tu compañero por un gestor de contraseñas.
  Guardalo **fuera** de la carpeta del proyecto (por ejemplo, en Descargas). No lo subas ni lo mandes
  por chat, y no pegues claves en la conversación con Claude.

## Pasos

1. Cloná el repo y abrí la carpeta con Claude Code. Confiá en la carpeta y **aprobá las conexiones**
   que propone.
2. Escribí **`/arrancar`** y decile dónde guardaste el archivo. Instala, configura, prepara la base
   local, levanta la app y te avisa qué falta.
3. Cuando te lo pida, escribí **`/mcp`** y tocá **Authenticate** en Trello, Supabase y Render.

## Si cambian las claves

Con el archivo nuevo, decile a Claude `/arrancar cambiaron las claves`.

## Para tener en cuenta

- **Las claves son compartidas.** Lo que hagas en GitHub y lo que gaste el asistente figura en las
  mismas cuentas. Si se pierde una compu, hay que cambiarlas para los dos.
- ⚠️ **Mercado Pago es el real**, también en tu compu: un pago con tarjeta de prueba cobra plata de
  verdad. Usá montos chicos y **reintegralo desde tu panel local** antes de borrar la base (ahí está
  registrado el pago). Los avisos de Mercado Pago no llegan a tu compu sin un túnel.
- En tu compu todo corre contra una base local y un inicio de sesión simulado. Producción no se toca, y
  el código solo se sube con `/subir` (reglas en `CLAUDE.md`).
