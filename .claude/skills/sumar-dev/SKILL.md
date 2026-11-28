---
name: sumar-dev
description: Guía paso a paso para sumar (o dar de baja) a un desarrollador del proyecto - invitaciones en cada servicio, el archivo de claves que se le pasa por fuera y el mensaje con lo que tiene que hacer. Usar cuando quieran incorporar un nuevo dev, invitar a alguien al equipo o quitarle el acceso a alguien.
---

# Sumar un dev al equipo

Esto lo hace **quien invita**. Lo que hace la persona nueva está en `PRIMER-USO.md` y en `/arrancar`.

Guiá un paso por vez, en lenguaje simple, y esperá a que confirme antes de seguir. Las invitaciones las
hace el dev en la web de cada servicio: **no invites, borres ni cambies permisos por tu cuenta**.
Nunca muestres ni pidas claves en el chat.

## 0. Preguntá

El nombre y el **email** de la persona (y su usuario de GitHub, si lo tiene). No los guardes en el repo.

## 1. Imprescindible

| Servicio | Dónde se invita | Para qué | Ojo |
|---|---|---|---|
| **GitHub** | github.com/etherealqrlanding/qrlandingproject → Settings → Collaborators → *Add people* | clonar y subir código | puede escribir en `develop` y `main`, y `main` despliega a **producción**: se sube solo con `/subir` |
| **Trello** | tablero **BACKLOG** → *Compartir* → su email, como miembro | `/ticket` y los reportes del admin | no usar links de invitación abiertos |
| **Panel de develop** | tangoqr-dev.onrender.com/admin/admins → invitar con rol `admin` o `super_admin` | probar lo que se sube | solo un `super_admin` puede |

**Claude:** cada persona usa **su propia cuenta** (o un plan de equipo); no se comparte el usuario.

## 2. Opcional (solo si va a mirar bases o servidores)

La app local no los necesita. Preguntá si hacen falta antes de invitar.

- **Supabase** (organización → *Team* → *Invite*, rol *Developer*): ve los proyectos, **incluido el de
  producción con datos de clientes**. Sin esto, la conexión MCP de Supabase queda sin autorizar.
- **Render** (workspace → *Members*): el plan *Hobby* admite **una sola persona**; sumar a alguien
  requiere pasar a un plan pago (verificar el precio en render.com/pricing). Sin esto, no puede ver
  deploys ni logs, pero sí trabajar y subir: en `/subir` alguien confirma el deploy en el dashboard.
- **Panel de producción:** solo si va a operar el negocio.

## 3. El archivo de claves

`tangoqr-variables.env`, en el Escritorio de quien invita. **No está en el repo.** Antes de pasarlo,
comprobá que esté completo mostrando **solo los nombres**:

```bash
grep -oE '^[A-Z_]+=' ~/Desktop/tangoqr-variables.env | tr -d '='
```

Tienen que estar: `GITHUB_MCP_TOKEN`, `ANTHROPIC_API_KEY`, `ASSISTANT_AGENT_ID`,
`ASSISTANT_ENVIRONMENT_ID`, `ASSISTANT_GITHUB_TOKEN`, `TRELLO_API_KEY`, `TRELLO_TOKEN`,
`TRELLO_LIST_ID` y `MP_ACCESS_TOKEN` (si cambió la lista, ver `.claude/scripts/configurar-dev.mjs`).

Se pasa por un **gestor de contraseñas** (1Password, Bitwarden o similar), nunca por mail, WhatsApp ni
chat. Recordale a quien invita que ahí van la clave **real de Mercado Pago** y las suyas de GitHub,
Anthropic y Trello.

## 4. El mensaje para la persona nueva

Dáselo listo para copiar, sin claves:

> ¡Bienvenido/a a Tango QR! Para arrancar:
> 1. Aceptá las invitaciones de GitHub y Trello que te llegaron por email.
> 2. Instalá VS Code, la extensión **Claude Code** (entrá con tu cuenta de Claude), **Node 22** y
>    **Docker Desktop**.
> 3. Guardá en tu **Escritorio** el archivo `tangoqr-variables.env` que te paso por el gestor de
>    contraseñas. No lo subas ni lo mandes a nadie.
> 4. En VS Code: *Clone Git Repository* →
>    `https://github.com/etherealqrlanding/qrlandingproject.git` (te pide entrar a GitHub en el
>    navegador). Abrí la carpeta, confiá en ella y aprobá las conexiones que propone.
> 5. En el chat de Claude escribí **`/arrancar`** y seguí lo que te pida (autorizar en el navegador).

## 5. Comprobar

Cuando la persona termine: que corra `node .claude/scripts/diagnostico-dev.mjs` (sin ningún `✗`), que
abra su web local, entre al panel y traiga un ticket con `/ticket`.

## Baja de un dev

1. Quitarle el acceso: GitHub (Collaborators), Trello, Supabase, Render y los paneles de develop y prod.
2. **Cambiar todas las claves compartidas**, porque las tiene en su compu: token de GitHub, Anthropic,
   Trello y **Mercado Pago**.
3. Actualizar `tangoqr-variables.env`, las variables en Render (develop y prod) y avisar a quien quede:
   `/arrancar cambiaron las claves`.
