# Contexto de negocio — Tango QR / Ethereal Tours

Memoria compartida del negocio. Si una regla cambia, actualizá este archivo en el mismo PR que el
código. Las fuentes están citadas para poder verificarlas.

## Actores

| Actor | Qué hace | Dónde vive |
|---|---|---|
| **Cliente** (turista) | Compra un show/cena en una casa de tango desde la landing | sin login |
| **Vendedor** (`sellers`) | Reparte su QR `?ref=CODIGO` y gana comisión. Tiene portal propio | Supabase Auth → `requireSeller` |
| **Sub-vendedor** (`seller_members`) | Persona del equipo de un vendedor (ej. conserje de un hotel). **No tiene login**: firma la venta con un PIN corto | migr. 044, `services/pin.ts` |
| **Admin del vendedor** | Aprueba reclamos de atribución con su propio PIN de administrador | migr. 045, 053 |
| **Admin interno** (`admin_users`) | Panel interno. Roles: `super_admin`, `admin`, `operator` | `requireAdmin`, `requireRole` |
| **Casa de tango** | Producto (`products`) con tiers/servicios (`product_options`) | catálogo |

**Perfil de vendedor** (`seller_kind`): `recepcion`, `choferes`, `guias`, `agencias`, `freelance`,
`comercios`, o `sin_especificar`. Se define en `api/src/services/commission.ts` y en
`apps/web/src/lib/sellerKinds.ts`, y **los dos tienen que coincidir**.

## Atribución

- La landing guarda el `ref` en la cookie `et_ref` por 30 días (`useRefCapture`). En el checkout
  se persiste en `order_attributions`.
- **Reclamo de atribución** (migr. 053): un sub-vendedor puede reclamar una venta online sin
  vendedor usando su PIN. Queda `pending` hasta que el admin del vendedor la aprueba con su PIN.
  Solo puede haber un reclamo pendiente por orden.
- Los sub-vendedores son **trazabilidad interna**: no cambian la comisión ni la liquidación.
  El vendedor padre cobra.
- La función "Mi equipo" se habilita por cuenta (`sellers.team_enabled`, `requireTeamEnabled`).

## Comisiones — dos modelos (migr. 016)

| Medio | Comisión del vendedor | Quién le paga a quién | Marca de liquidación |
|---|---|---|---|
| **Online** (tarjeta MP/Payway, PIX) | `commission_percent% × total` | Nosotros cobramos y **le liquidamos** la comisión | `order_attributions.paid_to_seller_at` |
| **Efectivo** | `total − neto` | El vendedor cobra todo y **nos rinde el neto** | `order_attributions.net_settled_at` |

**% efectivo** = base del perfil (setting por `seller_kind`, default 10) + ajuste del tier
(`product_options.commission_adjustment_percent`). Si hay un override para esa combinación
(`option_kind_commission_adjustments`), el override **reemplaza** al ajuste del tier en vez de
sumarse. El resultado se acota a 0–100. Ver `computeEffectiveCommissionPercent`.

**Congelamiento:** se calcula **una sola vez** al crear la orden y queda en
`commission_percent_snapshot`. Lo mismo pasa con `net_total_usd_snapshot`, `exchange_rate_used` y
`commission_exchange_rate_used`.
- Si se amplía o se reduce una orden en efectivo, el neto se escala proporcionalmente al nuevo
  subtotal usando solo los valores congelados (`recomputeCashCommission`).
- El fee de Mercado Pago **no** se descuenta de la comisión. `mp_fee_pct_snapshot` quedó obsoleto.

## Moneda y tipo de cambio

- Los precios del catálogo están en **USD**. El cobro con tarjeta es en **ARS** y PIX cobra en
  **BRL** vía Nautt.
- El dólar oficial (venta) se toma de dolarapi.com cada 30 min si el modo es `auto`. El admin puede
  sumarle un **markup %**.
- Al cliente se le cobra con el markup incluido. La comisión se calcula **sin markup**
  (`commission_exchange_rate_used`, migr. 064), porque el markup es ganancia de la plataforma.

## Medios de pago

> ⏳ Al 2026-11-27, los interruptores globales, Payway y `orders.card_provider` (migr. 070) viven
> solo en la rama `feature/medios-de-pago-globales`: **todavía no están en develop ni en prod**. Hoy
> en prod la tarjeta es solo Mercado Pago, más PIX. Sacá esta nota cuando esa rama llegue a `main`.

- **Interruptores globales** (`paymentMethodsLogic.ts`): `mercadopago`, `pix`, `payway`.
  - Tiene que quedar al menos uno prendido.
  - No se puede prender un medio sin credenciales.
  - Default: MP y PIX prendidos, Payway apagado.
- **"Tarjeta"** se muestra como un solo botón. Primero intenta con Mercado Pago y, si falla, pasa a
  Payway de respaldo cuando está prendido.
  - `payment_method` sigue valiendo `'mercadopago'` para **todo** cobro con tarjeta, para no romper
    los reportes.
  - `orders.card_provider` indica quién cobró de verdad (migr. 070). Sirve para saber a quién pedir
    el reembolso y qué webhook aplicar.
- Payway hoy solo está en modo `mock` para local; la integración real está pendiente.
- **Efectivo** no es un interruptor global: es un permiso por vendedor (`sellers.is_permanent`).

## Estados de orden (`order_status`)

`pending` → `paid` | `failed` | `cancelled` | `refunded` | `expired`

- Una orden en efectivo creada por un vendedor queda `pending` hasta que confirma el cobro. Si no lo
  confirma en **24 h**, pasa a `expired` ("Caducada"). Lo hace un barrido cada 15 min
  (`expireOrders.ts`).
- Las órdenes MP y PIX abandonadas también caducan, pero **antes se re-consulta el estado real del
  pago**. Nunca se caduca un pago legítimo.
- El cupo se congela durante el checkout con `checkout_holds`, que se reconcilian y purgan
  (`expireHolds.ts`).
- Las órdenes canceladas, reintegradas, caducadas o fallidas se auto-archivan tras N días
  (`autoArchiveOrders.ts`). El vendedor puede restaurarlas.
- Los webhooks son **idempotentes**: un webhook que llega para una orden ya en estado terminal se
  ignora y se registra en `logPaymentEvent`.
- Los **addons** (ampliaciones) tienen sus propios estados: `pending`, `paid`, `expired` y
  `cancelled`.

## Producto

- Casa → tiers/servicios (`product_options`) con precios de adulto, menor e infante, cada uno con su
  etiqueta de edad (`accepts_children` y `*_age_label`).
- **Traslado** opcional al hotel, con precio por zona:
  - Palermo tiene su propio precio (`transfer_price_usd_palermo`); el resto de las zonas usa el
    precio general.
  - El **neto** del traslado también varía por zona (migr. 066 y 067).
- ⚠️ La migración `067_backfill_child_price_placeholder` cargó **precios de menor FAKE** (50 % del
  precio de adulto). Hay que revisarlos casa por casa en el admin.

## Glosario rápido

- **Neto**: lo que la casa o la plataforma se queda. En efectivo es lo que el vendedor nos rinde.
- **Rendir / liquidar**: saldar la deuda entre vendedor y plataforma.
- **Ampliación / reducción**: modificar una reserva ya creada (`orderIncrease.ts`,
  `orderReduction.ts`, `orderAddon.ts`).
- **Hold**: reserva temporal de cupo mientras el cliente paga.
- **Voucher**: PDF que recibe el cliente (`voucherPdf.ts`).
