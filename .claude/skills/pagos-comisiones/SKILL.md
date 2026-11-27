---
name: pagos-comisiones
description: Checklist obligatorio antes y después de tocar checkout, webhooks (Mercado Pago, Nautt/PIX, Payway), medios de pago, efectivo, comisiones, netos, tipo de cambio, ampliaciones/reducciones o liquidaciones de vendedores. Usar ante cualquier cambio en api/src/routes/checkout.ts, services/{commission,orderCommission,paymentMethodsLogic,mercadopago,nautt,payway,orderIncrease,orderReduction,orderAddon,expireOrders,expireHolds}.ts o repos/orders.ts.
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

   Las ampliaciones y reducciones escalan desde esos valores (`recomputeCashCommission`); nunca
   usan el precio ni el % vigente.
3. Tipo de cambio:
   - Al **cliente** se le cobra con markup.
   - La **comisión** se calcula sin markup.
4. Tarjeta:
   - `payment_method = 'mercadopago'` para todo cobro con tarjeta, aunque lo haya cobrado Payway.
   - El proveedor real va en `card_provider`.
   - No cambies esa convención sin revisar todos los reportes que filtran por `payment_method`.

## Mientras lo escribís

- **Webhooks idempotentes:**
  - Las transiciones de estado van en un solo `UPDATE … WHERE status = 'pending'`, para que dos
    entregas del mismo webhook no paguen ni notifiquen dos veces.
  - Un webhook que llega para una orden en estado terminal se ignora y se registra con
    `logPaymentEvent`.
- **No confíes en el payload del webhook:** el estado del pago se re-consulta a la API del
  proveedor.
  - MP: firma obligatoria en prod.
  - Nautt: firma Svix o token.
- **Cupo:** respetá `checkout_holds` y la guarda `AvailabilityError` (responde 409), que corre dentro
  de la transacción.
- **Caducidad:** antes de pasar una orden online a `expired`, se sincroniza con el proveedor.
  Nunca se caduca un pago aprobado.
- **Lógica pura afuera:** reglas nuevas en funciones sin DB ni config (como `paymentMethodsLogic.ts`
  y `orderCommission.ts`), con un test en `api/tests/`.
- Los mensajes de error al usuario van en español y son claros. Fijate cómo lo resuelve
  `validateSwitchChange`.
- `PAYWAY_MODE=mock` solo en local. No integres Payway real sin credenciales ni la documentación del
  proveedor.

## Verificación (obligatoria)

1. `npm --workspace api test`: verde, con un test nuevo que cubra el caso que cambiaste.
2. Typecheck de API y de web.
3. Recorré a mano el flujo afectado en local:
   - **Efectivo:** crear la orden desde el portal del vendedor, confirmar el cobro y ver la comisión
     y el neto en el admin.
   - **Online:** usar credenciales de **test** de MP. Para el webhook hace falta un túnel en
     `WEBHOOK_PUBLIC_URL`.
   - **Ampliación o reducción:** verificar que el neto escala proporcionalmente y que el % no cambia.
4. Nunca pruebes con cobros reales ni contra la base de prod.

## Cierre

Reportá:
- qué modelo de comisión afecta el cambio
- si toca órdenes existentes (debería ser que no)
- qué tests agregaste
- qué flujo probaste a mano y qué quedó sin probar
