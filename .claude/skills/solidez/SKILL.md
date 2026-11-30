---
name: solidez
description: Medir el índice de solidez de Tango QR (0 a 100) y mantener sus registros (riesgos y áreas críticas). Usar al cerrar una auditoría, antes de /subir un cambio grande, o cuando el dev pregunta "cómo estamos", "qué tan sólida está la app" o qué conviene arreglar primero.
---

# Índice de solidez

Un número de 0 a 100 para ver, prueba tras prueba, si la aplicación está más firme. Se calcula con
`scripts/solidez.mjs` y cada medición queda en `scripts/solidez/historial.json`, con la fecha y
el commit. Va versionado, así los dos devs ven la misma evolución.

## Correrlo

```bash
npm run solidez                       # mide y guarda la medición
npm run solidez -- --sin-guardar      # mide sin guardar (para probar)
npm run solidez -- --sin-escenarios   # sin base local (los escenarios cuentan 0)
```

Usa Node 22 y la base LOCAL (los escenarios se niegan si `DATABASE_URL` no es localhost). Corre
todo de a uno y tarda unos minutos.

Sale con 1 si un check o un escenario falló: `/subir` y `/release` lo usan como compuerta, y la
medición que guarda va en el mismo commit. Sin base local, los escenarios cuentan 0 pero no traban.

## Qué mide (100 puntos)

| Dimensión | Pts | De dónde sale |
|---|---|---|
| Checks verdes | 15 | typecheck y tests de API y web |
| Cobertura de lógica crítica | 15 | líneas y ramas de la lista `CRITICOS` del script. Un módulo sin tests cuenta 0 |
| Áreas críticas con prueba | 20 | `scripts/solidez/areas.json`: áreas del negocio con una prueba automática que pasa |
| Escenarios contra base local | 15 | `api/scripts/escenarios/*.mts` (última línea: `N OK, M fallas`) |
| Riesgos conocidos cerrados | 25 | `scripts/solidez/riesgos.json`: peso cerrado / total (alta 5, media 2, baja 1) |
| Seguridad e higiene | 10 | `npm audit` de producción, ningún `.env` versionado, CI con chequeo de RLS |

## Mantener los registros (lo que hace honesto al número)

- **Cada auditoría** agrega a `riesgos.json` lo que encuentra, con `estado: "abierto"`. Cuando se
  arregla y llega a prod, se pasa a `"cerrado"` con la fecha. Nunca se borra un riesgo: si
  descubrir uno nuevo baja el índice, el número está diciendo la verdad.
- **Lógica nueva crítica** (pagos, comisiones, cupos, precios): se agrega la prueba y se apunta en
  `areas.json`. Si es un módulo puro nuevo, se suma a `CRITICOS` en el script.
- **Escenario nuevo**: un `.mts` en `api/scripts/escenarios/` que cree y borre sus propios datos,
  que se niegue fuera de localhost y que termine con `N OK, M fallas`.
- No se cambian los pesos para "subir el número". Si un peso está mal, se discute con el dev y
  se anota el porqué en el commit.

## Cómo reportarlo

Mostrá el total, la diferencia con la medición anterior y la tabla de dimensiones. Después, las
3 a 5 acciones que más suben el índice: el script las ordena por puntos. Traducí cada acción a
lenguaje de negocio (qué riesgo real cierra).
