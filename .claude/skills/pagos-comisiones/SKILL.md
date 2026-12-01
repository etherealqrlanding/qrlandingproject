---
name: pagos-comisiones
description: Checklist obligatorio antes y después de tocar checkout, webhooks (Mercado Pago, Nautt/PIX, Payway), medios de pago, efectivo, comisiones, netos, tipo de cambio, ampliaciones/reducciones o liquidaciones de vendedores. Usar ante cualquier cambio en api/src/routes/checkout.ts, services/{commission,commissionRule,orderCommission,bookingTotalsLogic,exchangeRateLogic,paymentTransitionLogic,refundLogic,webhookSignature,paymentMethodsLogic,mercadopago,nautt,payway,orderIncrease,orderReduction,orderAddon,expireOrders,expireHolds}.ts, repos/{orders,addons,checkoutHolds,availability,sellers}.ts o las rutas de liquidaciones.
---

# Cambios en pagos y comisiones

Es la zona donde un bug cuesta plata real: cobros duplicados, comisiones mal pagadas o cupos
sobrevendidos. Antes de empezar, leé `.claude/contexto/negocio.md`, en particular las secciones de
comisiones, medios de pago y estados.

## Antes de escribir código

1. Identificá cuál de los **dos modelos** de comisión afecta el cambio:
   - **Online** (tarjeta y PIX): `%` × total; nosotros le liquidamos al vendedor.
   - **Efectivo**: total − neto; el vendedor nos rinde el neto.

   Muchos bugs vienen de aplicar la lógica de uno al otro.
2. Confirmá que **no** se recalculan valores congelados de órdenes existentes:
   - `commission_percent_snapshot`
   - `net_total_usd_snapshot`
   - `exchange_rate_used`
   - `commission_exchange_rate_used`

   Las ampliaciones y reducciones parten de esos valores y del neto por persona guardado (`recomputeCashCommission`); nunca
   usan el precio ni el % vigente.
3. Tipo de cambio:
   - Al **cliente** se le cobra con markup.
   - La **comisión** se calcula sin markup.
4. Tarjeta:
   - `payment_method = 'mercadopago'` para todo cobro con tarjeta, aunque lo haya cobrado Payway.
   - El proveedor real va en `card_provider`.
   - No cambies esa convención sin revisar todos los reportes que filtran por `payment_method`.
   - **"Online" en totales y liquidaciones es tarjeta Y PIX**: `payment_method IN ('mercadopago','pix')`
     (o `<> 'cash'`). Un filtro solo por `'mercadopago'` deja la comisión de PIX sin liquidar.
5. Buscá si ya existe la regla pura antes de escribir una nueva (todas con tests en `api/tests/`):

   | Regla | Módulo |
   |---|---|
   | Totales de una reserva nueva (entradas, traslado por zona, infantes, neto) | `bookingTotalsLogic.ts` |
   | % de comisión (base + ajuste del tier, el override reemplaza) | `commissionRule.ts` |
   | Dólar con markup / sin markup, conversión a ARS | `exchangeRateLogic.ts` |
   | Qué evento de pago puede cambiar una orden (doble cobro, tardíos) | `paymentTransitionLogic.ts` |
   | Plan de reintegro y claves de idempotencia | `refundLogic.ts` |
   | Ampliar / reducir (simétricos) y neto en efectivo | `orderIncrease.ts`, `orderReduction.ts`, `orderCommission.ts` |
   | Firmas de webhooks de MP y Nautt | `webhookSignature.ts` |
   | Días de la casa y del tier, horario límite, horizonte | `operatingDayLogic.ts`, `bookingWindowLogic.ts` |

## Mientras lo escribís

- **Webhooks idempotentes:**
  - Todo evento de pago pasa por `updateOrderFromPayment` (lock de fila + `decidePaymentUpdate`).
    Una orden pagada solo cambia por eventos de SU mismo pago; nunca un `UPDATE` de estado directo.
  - Un webhook que llega para una orden en estado terminal se ignora y se registra con
    `logPaymentEvent`. Si es un pago aprobado que hay que reconciliar, `alertCriticalPaymentOnce`.
- **Cambios de estado manuales o de vendedor:** atómicos con `WHERE status = <el que se leyó>`
  (o `IN (...)`), y 409 si no afectó filas. Una orden pagada online no se cierra sin reintegro.
- **No confíes en el payload del webhook:** el estado del pago se re-consulta a la API del
  proveedor.
  - MP: firma obligatoria en prod.
  - Nautt: firma Svix o token.
- **Cupo:** todo lo que (vuelve a) ocupar cupo pasa por `checkAvailabilityTxLocked` dentro de la
  transacción: orden, hold, ampliación, reprogramación, hold vencido revivido, orden reactivada.
  - **Orden de locks:** primero el advisory lock de cupo (opción+fecha), después las filas
    (`FOR UPDATE`). Al revés se arman deadlocks con las otras rutas.
  - El cupo ocupado se cuenta SIEMPRE con `option_booked_pax` (órdenes + ampliaciones pendientes +
    holds vigentes). No escribas otra suma a mano.
  - Al cerrar una orden (cancelar, caducar, reintegro total) se cancelan sus ampliaciones pendientes.
- **Modificaciones:** los totales de la orden se mueven por DELTA (lo cobrado / lo reintegrado),
  nunca se pisan con el subtotal. Con una ampliación pendiente no se reduce ni se crea otra.
- **Comisión ya liquidada** (`paid_to_seller_at`): no se recalcula. Usá siempre
  `updateAttributionCommission`, nunca un `UPDATE order_attributions` directo.
- **Cambios del admin sobre una venta atribuida:** `tellSeller` / `notifySellerOrderChangedByAdmin`,
  siempre, aunque no se notifique al cliente.
- **Caducidad:** antes de pasar una orden online a `expired`, se sincroniza con el proveedor.
  Nunca se caduca un pago aprobado.
- **Lógica pura afuera:** reglas nuevas en un `*Logic.ts` sin DB ni config, con un test en
  `api/tests/`. Si es crítica, sumala a `CRITICOS` en `scripts/solidez.mjs` y a
  `scripts/solidez/areas.json` (ver `/solidez`).
- Los mensajes de error al usuario van en español y son claros. Fijate cómo lo resuelve
  `validateSwitchChange`.
- `PAYWAY_MODE=mock` solo en local. No integres Payway real sin credenciales ni la documentación del
  proveedor.

## Verificación (obligatoria)

1. `npm --workspace api test`: verde, con un test nuevo que cubra el caso que cambiaste.
2. Typecheck de API y de web.
3. Escenarios contra la base LOCAL (crean y borran sus datos): desde `api/`,
   `npx tsx scripts/escenarios/<nombre>.mts` (pagos, modificaciones, cupos-liquidaciones, barridos,
   auth-equipo). Si cambiaste SQL, es la única prueba que lo ejecuta de verdad: el typecheck no
   valida SQL. Si la regla nueva toca la base, agregá un caso al escenario que corresponda.
3b. **Banco de pruebas de pagos** (`npm run banco`): verde. Si cambiaste un comportamiento o hay
   un caso nuevo, agregalo ahí (`api/scripts/escenarios/banco-pagos.mts`).
3c. Si cambiaste pantallas de compra, retorno o reintegro, o algo de Payway: `npm run banco:navegador`
   y mirá las capturas.
4. Recorré a mano el flujo afectado:
   - **Efectivo:** crear la orden desde el portal del vendedor, confirmar el cobro y ver la comisión
     y el neto en el admin.
   - **Online:** en develop. Por decisión de Agus (2026-11-28) develop usa las credenciales reales
     de MP y se prueba con tarjetas reales: montos chicos y reintegrar después. Para el webhook en
     local hace falta un túnel en `WEBHOOK_PUBLIC_URL`.
   - **Ampliación o reducción:** verificar que el neto da lo mismo que una reserva nueva y que el % no cambia.
5. Nunca contra la base de prod.
6. Si encontraste o cerraste un riesgo, actualizá `scripts/solidez/riesgos.json`.

## Cierre

Reportá:
- qué modelo de comisión afecta el cambio
- si toca órdenes existentes (debería ser que no)
- qué tests agregaste
- qué flujo probaste a mano y qué quedó sin probar
