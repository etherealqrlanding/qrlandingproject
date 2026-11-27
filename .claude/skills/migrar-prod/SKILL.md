---
name: migrar-prod
description: Ver el estado de las migraciones en Supabase develop y prod, y aplicarlas a mano en los casos especiales (antes de un deploy o en dos pasos). Es la ÚNICA excepción a la regla "nunca tocar prod". Usar SOLO cuando el dev escribe /migrar-prod o pide revisar o aplicar migraciones en develop o prod.
disable-model-invocation: true
---

# Migraciones en develop y prod (Supabase)

## Cómo se migra normalmente: solo, con el deploy

El comando de arranque de la API en Render es `node api/dist/migrate.js && node api/dist/index.js`
(ver `arquitectura.md`). Entonces:
- **push a `develop`**: Render migra Supabase develop (`ethereal-develop`) al arrancar.
- **push a `main`**: Render migra Supabase **prod** al arrancar.

El camino de todos los días es `/subir`, no esta skill. **Pasar a `main` es migrar prod.**

Esta skill sirve para tres cosas:
1. **Ver el estado** (`estado`): qué migraciones le faltan a develop y a prod. Es de solo lectura.
2. **Aplicar antes del deploy:** cuando conviene que el esquema esté listo antes de que llegue el
   código. Por ejemplo, una migración lenta que no conviene correr durante el arranque.
3. **Cambios destructivos en dos pasos.** Para quitar o renombrar algo que el código viejo usa:
   - deploy 1: el código deja de usarlo.
   - deploy 2: la migración que lo quita.
   Esta skill verifica el estado entre los dos.

Esta es la **única** forma en que el agente toca una base remota directamente. Fuera de esta
skill rige la regla dura #1 de `CLAUDE.md`, y el hook `guard-prod-db` bloquea cualquier otro camino.
**Orden fijo: local → develop → prod.** El script no deja aplicar en prod si develop tiene
pendientes.

## Setup (una vez por máquina, lo hace el dev)

Dos archivos gitignoreados, cada uno con una sola línea `DATABASE_URL=…`:
- `api/.env.develop.local` → proyecto Supabase de develop. Además de `DATABASE_URL`, lleva
  `SUPABASE_URL` y `SUPABASE_SERVICE_ROLE_KEY`, que usa `sembrar-develop.sh`.
- `api/.env.prod.local` → proyecto Supabase de prod

El agente **no** los lee ni los crea: si faltan, pedile al dev que los cree.
Usá la URL de conexión directa o la del *session pooler*. Evitá la del *transaction pooler*
(puerto 6543), que no se lleva bien con migraciones.

## 1. Antes de aplicar

- Las migraciones tienen que estar **aplicadas en local y probadas** (`/nueva-migracion`). Los
  checks tienen que estar en verde.
- Leé cada `.sql` pendiente y resumí **qué hace con las filas existentes**. Frená y pedí
  aprobación aparte si hace alguna de estas cosas:
  - toca columnas congeladas (`*_snapshot`, `*_used`), aunque sea un backfill (regla dura #2)
  - `DROP`, `TRUNCATE`, `DELETE` o un `UPDATE` sin `WHERE` acotado
  - un `ALTER` que bloquea una tabla grande (`orders`, `order_attributions`) mientras hay ventas

## 2. Estado

```bash
sh .claude/scripts/migrar.sh develop estado
sh .claude/scripts/migrar.sh prod estado
```

El comando se corre **solo**, sin `cd`, `&&` ni `;`. Si no, el hook lo bloquea.
Mostrale al dev el host y la lista de pendientes de cada base. La salida nunca trae la URL completa.
- Si prod tiene pendientes que develop no tiene, algo está mal: frená y explicalo.
- Si una base no conecta, puede ser que el proyecto de Supabase esté **pausado** (los free se
  pausan sin uso). Pedile al dev que lo revise en el dashboard de Supabase.

## 3. Aplicar en develop

Preguntá con `AskUserQuestion`: "¿Aplico en develop: 071_x.sql, 072_y.sql?".

```bash
sh .claude/scripts/migrar.sh develop aplicar 071_x.sql,072_y.sql
```

Pedile al dev que pruebe en develop el flujo afectado. No sigas a prod en el mismo paso sin su OK.

## 4. Aplicar en prod

Antes de preguntar:
- Recordá en una línea que **esto modifica la base de producción, con ventas reales**.
- Preguntá si hay **backup reciente** en Supabase (Database → Backups) o si conviene hacer uno.

Preguntá con `AskUserQuestion`: "¿Aplico en PROD: 071_x.sql, 072_y.sql?", con las opciones *Sí,
aplicar en prod* / *Todavía no*. La confirmación vale solo para esa lista exacta.

```bash
sh .claude/scripts/migrar.sh prod aplicar 071_x.sql,072_y.sql
```

Si falla, la migración que falló se revierte sola (cada archivo corre en su propia transacción),
pero las anteriores de la lista quedan aplicadas. Reportá la salida tal cual y no reintentes sin
hablar con el dev.

## 5. Cierre

Corré `estado` en las dos bases. Reportá:
- qué se aplicó y dónde
- qué hace con los datos existentes
- qué falta: el deploy con `/subir`, o el segundo paso si era un cambio destructivo

Cuando el código llegue a `main`, el migrador de Render va a encontrar todo aplicado y no va a
hacer nada.
