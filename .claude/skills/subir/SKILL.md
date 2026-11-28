---
name: subir
description: Commitear y subir cambios con verificación y confirmación explícita del dev (checks, revisión del diff, resumen, commit a develop y promoción a main, que es lo que despliega Render a prod). Usar SOLO cuando el dev escribe /subir o pide "subilo", "commitealo", "mandalo a prod".
disable-model-invocation: true
---

# Subir cambios (commit → develop → main/prod)

**Render despliega `main` a producción.** Todo lo que llega a `main` sale a prod en minutos.
Por eso esta skill tiene dos confirmaciones: una para commitear y subir a `develop`, y otra
para pasar a `main`. Nunca saltees una confirmación, aunque el dev haya dicho "subí todo" antes:
la confirmación vale para el resumen que le mostraste, no para cambios posteriores.

Flujo actual (acordado el 2026-11-27, provisorio mientras el equipo es chico):
se trabaja sobre `develop` o sobre una `feature/*`, y `main` se adelanta para quedar **idéntica** a
`develop` (`--ff-only`). No hay PRs todavía. Cuando se restrinja, este paso pasa a ser un PR
`develop → main` (ver `/release`).

En esta Mac, git necesita `DEVELOPER_DIR=/Library/Developer/CommandLineTools` si
`xcode-select` apunta a un Xcode inexistente.

## 1. Estado de partida

```bash
git fetch origin
git status -sb
git rev-list --left-right --count origin/main...origin/develop   # tiene que dar "0 0"
```

- Si `main` y `develop` **divergieron** (alguien commiteó directo a `main`), frená. Mostrá los
  commits de cada lado y preguntá cómo seguir. Nunca hagas `--force` ni `reset` sobre ramas
  compartidas.
- Si estás en una `feature/*`, hacé `git log origin/develop..HEAD` para ver qué commits trae.

## 2. Checks + índice de solidez (de a uno: la Mac tiene 8 GB)

```bash
npm run solidez
```

Corre, de a uno, los 4 checks (typecheck y tests de API y web), los escenarios contra la base local
y `npm audit`. Calcula el índice y guarda la medición en `scripts/solidez/historial.json`. Ese
archivo **va en el mismo commit**: así cada subida queda con su número.

- Si sale con error (un check o un escenario en rojo), frená y mostrá la salida tal cual. No se
  sube nada en rojo.
- Si el índice **bajó** respecto de la medición anterior, decilo en el resumen y explicá por qué
  (por ejemplo, un riesgo nuevo registrado). Bajar no bloquea; subir en rojo sí.
- Sin base local los escenarios cuentan 0 y el script lo avisa: decíselo al dev.
- Si no hace falta guardar la medición (p. ej. un cambio solo de docs), alcanza con los 4 checks
  sueltos: `cd api && npx tsc -p tsconfig.json --noEmit`, `npm --workspace api test`,
  `cd apps/web && npx tsc -b --noEmit`, `npm --workspace apps/web test`.

## 3. Revisión del diff

Mirá `git status`, `git diff --stat` y después el diff completo (incluí también los commits que
todavía no están en `develop`). Aplicá el checklist del paso 2 de `/release`. Además:

- **Nada de secretos:** ni `.env*`, ni tokens o claves en el código, ni `api/tmp-test-emails/`, ni `dist/`.
  Agregá los archivos **por nombre** (`git add <archivo>`), nunca `git add -A` ni `git add .`.
- **Cambios que no son del tema** (por ejemplo, un `package-lock.json` que cambió por un
  `npm install`): mencionalos aparte y preguntá si van o no.
- **Migraciones nuevas en `api/migrations/`:** marcalas bien a la vista (ver el paso 6).
- **Variables nuevas en `config.ts` que sean obligatorias:** hay que cargarlas en Render **antes**
  de que el cambio llegue a `main`. Si no, la API no arranca en prod.

## 4. Resumen y primera confirmación

Mostrale al dev:

| | |
|---|---|
| Rama origen → destino | p. ej. `feature/x → develop` |
| Archivos | lista corta, separando código / config / docs |
| Mensaje(s) de commit | en español, estilo `feat(pagos): …` / `fix: …` / `chore(agente): …` |
| Checks | los 4 con su resultado, más los escenarios |
| Índice de solidez | el total y la diferencia con la medición anterior |
| Migraciones | sí/no, cuáles |
| Variables de entorno nuevas | sí/no, cuáles, y si hay que cargarlas en Render |
| Riesgos | lo que podría romper en prod, en lenguaje de negocio |

Preguntá con `AskUserQuestion`: "¿Commiteo y subo a develop?", con las opciones *Sí, subir a
develop* / *Cambiar algo* / *Cancelar*. Sin un "sí" explícito, no commitees.

## 5. Commit y push a develop

```bash
git add <archivos confirmados>
git commit -m "<mensaje>"        # con la línea Co-Authored-By que pida el sistema
git switch develop && git pull --ff-only origin develop
git merge --ff-only <feature>    # si no es fast-forward: git merge --no-ff y avisá
git push origin develop
```

### 5b. Verificar el deploy de develop (MCP de Render, solo lectura)

El push dispara el deploy de `ethereal-api-develop` (`srv-d9kd21ajobas738heg6g`) y de la web
`tangoqr-dev` (`srv-dc4vunff3r2c73d04ep0`). La vieja `ethereal-web-develop` también despliega
hasta que se borre. El arranque de la API aplica las migraciones
nuevas en Supabase develop (`ethereal-develop`). Es la prueba real de las migraciones antes de prod.

- `list_deploys` de cada servicio hasta que el deploy del commit nuevo quede `live`. Revisá cada
  ~1 min, con un máximo de ~10 min.
- Si queda `update_failed` / `build_failed`, revisá `list_events` y `list_logs` de ese rango (busca
  `✗`, `failed`, `Error`). **No ofrezcas pasar a main**: reportá el error tal cual.
- Si hubo migraciones, confirmá en los logs que aparecen `✓ NNN_….sql`.
- Si el MCP de Render no está conectado, decilo y pedile al dev que confirme en el dashboard.
- Si `ethereal-api-develop` está **suspendido** (`get_service` → `suspended`), no hay deploy que
  verificar. Decilo en una línea y seguí al paso 6 solo con el OK explícito del dev, aclarando que
  el cambio llega a prod sin haber pasado por develop.

## 6. Segunda confirmación: pasar a main (deploy a prod)

Antes de preguntar, recordá en una línea que **esto despliega a producción en Render** y, si hay
migraciones nuevas, que **Render las va a aplicar en la base de prod al arrancar**, con ventas
reales. Listalas por nombre y resumí qué hacen con los datos existentes. Si alguna borra o renombra
algo que el código viejo usa, frená: va en dos deploys (ver `/migrar-prod`).
Solo se ofrece este paso si develop quedó `live` en 5b.

Preguntá: "¿Paso develop a main y despliego a prod?", con las opciones *Sí, a prod* / *Solo develop
por ahora*.

```bash
git switch main && git pull --ff-only origin main
git merge --ff-only develop      # si falla, main tiene algo que develop no: frená y preguntá
git push origin main
git switch develop
```

Al final, verificá que `git rev-list --left-right --count origin/main...origin/develop` dé `0 0`.

Después, seguí el deploy de prod igual que en 5b: `ethereal-api` (`srv-d88538l7vvec738fakq0`) y
`ticketstangoshow` (`srv-d8853cgjs32c73eovd5g`). Esperá a `live` y revisá los logs del arranque.
Si falla, la versión anterior sigue sirviendo. Reportá el error y **no** intentes arreglarlo con
otro push sin hablar con el dev.

## 6b. Asistente IA: actualizar el agente si cambió su conocimiento

Si el diff cambia cómo funciona un área (pantallas, reglas, mensajes), actualizá su sección de
`.claude/contexto/funcional.md` en el mismo commit: es lo que el asistente le explica al admin.

Si el diff toca `.claude/contexto/negocio.md`, `.claude/contexto/funcional.md`, `api/src/assistant/tools.ts` o
`api/src/assistant/assistantLogic.ts`, el agente de Managed Agents NO se actualiza solo con el deploy:
su prompt y sus herramientas se suben con `npm --workspace api run asistente:setup` (una vez por
entorno, con la key y los IDs de ese entorno). Recordáselo al dev en el cierre; si querés correrlo
vos, pedile el OK.

## 7. Cierre

Reportá:
- los hashes de los commits y qué ramas se movieron
- el estado final de cada deploy en Render
- las migraciones aplicadas en cada base
- lo que haya quedado pendiente: variables en Render, archivos que no se subieron Si el cambio tocó una regla de negocio,
confirmá que `.claude/contexto/negocio.md` quedó actualizado en el mismo commit.
