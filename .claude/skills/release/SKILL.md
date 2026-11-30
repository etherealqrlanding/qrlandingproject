---
name: release
description: Verificación final de un cambio y armado del PR (checks de a uno, revisión del diff, migraciones, variables de entorno nuevas, descripción del PR en español). Usar cuando el dev pide cerrar, preparar el PR o "dejar listo para subir".
disable-model-invocation: true
---

# Release / PR

Render despliega desde GitHub, así que **lo que se mergea a la rama de deploy sale a producción**.
Esta skill solo prepara: commit, push y PR se hacen con confirmación del dev.

## 1. Checks + índice de solidez

```bash
npm run solidez
```

Corre de a uno los 4 checks, los escenarios contra la base local y `npm audit`, y guarda la
medición (ver `/solidez`). Si sale con error, frená y reportá la salida tal cual. No sigas con el PR.
Incluí el índice (y la diferencia con el anterior) en la descripción del PR.

## 2. Revisión del diff

`git diff develop...HEAD --stat` y después el diff completo. Buscá:

- **Migraciones nuevas:**
  - número único, que no choque con `develop` ni con `main`
  - idempotentes
  - que no toquen columnas congeladas (ver `/nueva-migracion`)
- **Variables de entorno nuevas en `config.ts`:**
  - ¿están en `.env.example`?
  - ¿son opcionales o tienen default? Si son obligatorias, **hay que cargarlas en Render antes del
    deploy**, porque si no, el server no arranca.
- **Pagos y comisiones:** si el diff toca esa zona, confirmá que se siguió `/pagos-comisiones`.
- Que no haya `console.log` de datos sensibles: tokens, emails de clientes o PINs.
- Que no queden archivos de `api/tmp-test-emails/`, `.env` ni `dist/`.
- Si cambió una regla de negocio, que `.claude/contexto/negocio.md` esté actualizado.
- Si se encontró o se cerró un riesgo, que `scripts/solidez/riesgos.json` esté actualizado.

## 3. PR

- Rama base: `develop` salvo que el dev diga otra cosa. Render despliega `main` a prod.
  Hoy no se usan PRs: se sube con `/subir`. Esta sección queda para cuando se restrinja `main`.
- Título estilo commit: `feat(pagos): …`, `fix: …`.
- Descripción en español con:
  - **Qué y por qué** (en lenguaje de negocio)
  - **Migraciones** (sí/no y cuáles)
  - **Variables de entorno nuevas** (y si hay que cargarlas en Render)
  - **Cómo se probó**
  - **Riesgos**
- Mostrale al dev el título y la descripción, y esperá el OK antes de `git push` / `gh pr create`.

## 4. Después del merge

Render aplica las migraciones nuevas solo, al arrancar la API: con el merge a `develop` en Supabase
develop, y con el merge a `main` en prod. Seguí los deploys con el MCP de Render (ver `/subir`, 5b).
Para cambios destructivos o migraciones que tengan que ir antes del código, usá `/migrar-prod`.
