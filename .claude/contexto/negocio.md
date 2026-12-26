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
| **Admin interno** (`admin_users`) | Panel interno. Roles: `super_admin`, `admin`, `operator` (consulta y estados de órdenes; lista de lo permitido en `adminRoleLogic.ts`) | `requireAdmin`, `requireRole` |
| **Casa de tango** | Producto (`products`) con tiers/servicios (`product_options`) | catálogo |

**Perfil de vendedor** (`seller_kind`): `recepcion`, `choferes`, `guias`, `agencias`, `freelance`,
`comercios`, o `sin_especificar`. Se define en `api/src/services/commission.ts` y en
`apps/web/src/lib/sellerKinds.ts`, y **los dos tienen que coincidir**.

## Atribución

- **Alias del recomendador** (migr. 077, `sellers.alias`): dos palabras con un punto, `foco.toro`. Es lo que el recomendador
  le dice al cliente: `tangoqr.net/foco.toro` (también `?ref=foco.toro`). Se asigna solo al crear (trigger) y a todos los
  existentes en la migración; el admin lo edita o pide una sugerencia. **Los alias anteriores siguen valiendo para siempre**
  (`seller_alias_history`, migr. 079) y nadie más puede tomarlos.
  Un alias nunca lleva guion y siempre lleva punto, así no se confunde con un código ni choca con una pantalla (`/shows`…).
  **El QR impreso apunta al CÓDIGO** (`/?ref=CODIGO`, `sellerQrLogic.ts`), nunca al alias, para que flyers y panfletos no se
  reimpriman jamás: el código **no se puede cambiar** (ni por la API), un recomendador **con ventas no se puede borrar** (se desactiva) y
  el código de uno borrado queda **retirado** (`retired_seller_codes`) para que un QR impreso no le acredite ventas a otra persona.
  **El código (`sellers.code`) sigue valiendo siempre** (QR impresos, cookies de 30 días) y es el que usa por dentro todo el
  circuito de ventas: la web traduce el alias al código una sola vez (`GET /api/ref/:token`, solo devuelve el código y solo de un
  recomendador activo). Panel, portal, QR y listados muestran el alias. Lógica y lista de palabras: `sellerAliasLogic.ts`.
- **Qué ve el pasajero al escanear el QR** (migr. 088, `sellers.welcome_mode` + `sellers.public_name`, `sellerWelcomeLogic.ts`): se separa lo
  interno de lo público. `name` (Nombre / Razón social) queda **solo para uso interno** y el **Perfil** (`kind`) solo define comisión y
  liquidación: ya no definen lo que lee el pasajero. La **presentación** se elige en el alta: **Neutro** (por defecto; "¡Bienvenido! Reservá tu
  show…", sin ninguna etiqueta de "Recomendado por…"), **Hotel** ("esta experiencia fue recomendada por [nombre visible]"; el nombre visible es
  obligatorio, máx. 40) y **Conserje** ("tu conserje te recomienda…"; no nombra al hotel aunque haya un nombre cargado). El nombre se muestra una
  sola vez y etiquetas internas como "Habitaciones" o "Recepción" no salen nunca. `GET /api/checkout/seller-info` ya no devuelve el nombre interno.
  Los pasos de "¿Qué podés hacer?" siguen el Perfil (el paso de pago lo arman los medios realmente habilitados). Todos los recomendadores
  existentes quedaron en Neutro salvo REC-3I7L (Hotel Carsson - Habitaciones): Hotel, "Hotel Carsson". El código del QR no cambia.
- **En los mails al pasajero** (desde el 26/12/2026) el recomendador se nombra con esa misma regla (`passengerSellerLabel`): el nombre visible solo en
  modo Hotel, "tu conserje" en Conserje y "tu recomendador" en Neutro. El nombre interno sale únicamente en los mails al admin y al recomendador.
- La landing guarda el `ref` (siempre el código) en la cookie `et_ref` por 30 días (`useRefCapture`). En el checkout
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
| **Online** (tarjeta MP/Payway, PIX) | `commission_percent% × servicio` (adultos y menores, **sin traslado**; ver abajo) | Nosotros cobramos y **le liquidamos** la comisión | `order_attributions.paid_to_seller_at` |
| **Efectivo** | `total − neto` | El vendedor cobra todo y **nos rinde el neto** | `order_attributions.net_settled_at` |

**Liquidaciones** (`repos/sellers.ts`, paneles del admin y del portal):
- "Online" es **tarjeta y PIX** (`payment_method IN ('mercadopago','pix')`) en totales, pendientes y
  `markCommissionsPaid`. Hasta el 2026-11-28 PIX quedaba afuera: su comisión no se podía liquidar.
- **Lo liquidado no cambia para atrás**: si una orden con `paid_to_seller_at` se reduce, se amplía o
  se reintegra, la comisión NO se recalcula (`updateAttributionCommission`). Queda un evento
  `commission_frozen_after_payout` con la diferencia, para ajustarla a mano en la próxima liquidación.
  El historial de liquidaciones muestra lo liquidado aunque la orden se haya reintegrado después.
- Neto a rendir, en todos lados (emails incluidos): `net_total_usd_snapshot` (× dólar de la orden en
  ARS) o, si la opción no tenía neto, `total − comisión`. Regla en `settlementLogic.ts` (copia en
  `apps/web/src/lib/cashNet.ts`, un test exige que coincidan).
- **No se rinde con una ampliación sin cobrar** (se rechaza todo el lote) y una venta ya rendida no
  admite el cobro de una ampliación: esa diferencia no se reclamaría nunca.
- **Cerrar con un cambio de estado una venta ya saldada** (neto rendido o comisión pagada) pide
  confirmación y motivo (409 `SETTLED_CONFIRM_REQUIRED`) y deja el ajuste anotado
  (`closed_after_net_settlement` o `commission_frozen_after_payout`).
- Las liquidaciones y las estadísticas por período se agrupan por día de Buenos Aires.
- El email y el aviso de "liquidamos / rendiste" suman solo las órdenes que esa operación marcó y informan el monto **en dólares y en pesos** (mails y aviso del portal).
- Cada cambio del admin sobre una venta atribuida le deja al vendedor un aviso en su portal
  (`notifySellerOrderChangedByAdmin`), aunque el admin destilde "notificar al cliente".
- **Efectivo y markup (política vigente, a propósito):** la comisión en ARS se calcula SIN markup,
  pero el neto a rendir es `neto × dólar con markup`. Por eso en efectivo
  total ≠ neto + comisión: la diferencia (markup sobre la comisión) le queda al vendedor. Cambiarlo
  es una decisión comercial, no un bug.
- **Pendiente:** saldo a favor/en contra automático para las diferencias de comisiones ya
  liquidadas (hoy se ajustan a mano con el evento `commission_frozen_after_payout`).

**Base de la comisión online (desde el 14/12, migr. 081):** el % se aplica solo al **servicio** (adultos × precio adulto +
menores × precio menor), no al traslado ni a los infantes. Ej.: 2 adultos a USD 108 con traslado a USD 12 → el 20 % va sobre
USD 216, no sobre USD 240. Las ventas se marcan con `order_attributions.commission_service_only` (TRUE las creadas desde esa
versión; FALSE las anteriores, que **conservan la regla vieja**: % × total cobrado, sin recalcular nada). Después la comisión se
mueve por delta (`commissionBaseLogic.ts`): ampliar o reducir suma o resta el % de lo que vale el servicio que cambia (quitar solo
el traslado no la toca); un reintegro parcial manual la baja en la proporción de lo cobrado. Efectivo no cambia (rinde el neto).

**Totales de una reserva nueva** (entradas, traslado por zona, infantes y neto): una sola función,
`computeBookingTotals` en `bookingTotalsLogic.ts`, que usan el checkout, el portal y la carga del admin.

**% efectivo** = base del perfil (setting por `seller_kind`, default 10) + ajuste del tier
(`product_options.commission_adjustment_percent`). Si hay un override para esa combinación
(`option_kind_commission_adjustments`), el override **reemplaza** al ajuste del tier en vez de
sumarse. El resultado se acota a 0–100. Regla pura en `commissionRule.ts` (con tests).

**Congelamiento:** se calcula **una sola vez** al crear la orden y queda en
`commission_percent_snapshot`. Lo mismo pasa con `net_total_usd_snapshot`, `exchange_rate_used` y
`commission_exchange_rate_used`.
- Cada venta guarda además el **neto por persona** (adulto, menor y traslado; migr. 076). Al ampliar o
  reducir en efectivo, al neto se le suma o resta exactamente lo que vale lo que cambia: da igual que
  reservar de nuevo. Las ventas anteriores a la 076 (o sin neto cargado) escalan en proporción al
  subtotal. Siempre con valores congelados (`recomputeCashCommission`); un traslado que se activa
  después congela su neto en ese momento.
- El fee de Mercado Pago **no** se descuenta de la comisión. `mp_fee_pct_snapshot` quedó obsoleto.

## Moneda y tipo de cambio

- **Cómo se escriben los montos** (desde el 2026-12-20): coma decimal y punto de miles en todos lados y en todos los idiomas, USD con dos decimales si no es entero ("USD 51,50"), ARS al peso ("ARS 85.233"). Antes convivían "USD 51.5" y "ARS 85.233" en la misma pantalla. Usar siempre `formatAmount`/`usd`/`ars` (web: `lib/formato.ts`; API: `services/moneyFormat.ts`).

- Los precios del catálogo están en **USD**. El cobro con tarjeta es en **ARS** y PIX cobra en
  **BRL** vía Nautt.
- El dólar oficial (venta) se toma de dolarapi.com cada 30 min si el modo es `auto`. El admin puede
  sumarle un **markup %**.
- Al cliente se le cobra con el markup incluido. La comisión se calcula **sin markup**
  (`commission_exchange_rate_used`, migr. 064), porque el markup es ganancia de la plataforma.

## Medios de pago

- **Interruptores globales** (`paymentMethodsLogic.ts`): `mercadopago`, `pix`, `payway`.
  - Tiene que quedar al menos uno prendido **y con credenciales**.
  - No se puede prender un medio sin credenciales; si queda prendido y las pierde, el cliente no lo ve.
  - Solo `super_admin` y `admin` pueden cambiarlos; cada cambio queda en `payment_events`.
  - Default: MP y PIX prendidos, Payway apagado.
- **"Tarjeta"** se muestra como un solo botón. Primero intenta con Mercado Pago y, si falla, pasa a
  Payway de respaldo cuando está prendido.
  - `payment_method` sigue valiendo `'mercadopago'` para **todo** cobro con tarjeta, para no romper
    los reportes.
  - `orders.card_provider` indica quién cobró de verdad (migr. 070), no cuál fue el último link
    generado. El reintegro se pide a quien cobró (`cardCharge.ts`).
  - Con Mercado Pago apagado, Payway cobra también las ventas del portal y del panel. Las
    **ampliaciones** se cobran solo con Mercado Pago.
- **Payway** (checkout propio de Payway, integrado y probado en su entorno de pruebas el 2026-11-29):
  - `PAYWAY_MODE`: `off`, `mock` (local), `sandbox` (pruebas; en develop con `PAYWAY_SANDBOX_OK=si`),
    `live` (cobros reales). Plantilla 1.
  - **No manda aviso de pago confiable**: se confirma consultando (retorno del cliente, barrido de
    holds cada 2 min y de órdenes cada 15 min). Con la API dormida (plan free) la confirmación espera.
  - Se une pago y reserva por `payway_operation_id` (migr. 075). El link se crea en pesos y los pagos
    informan centavos; un aprobado por otro monto no confirma y alerta al admin.
  - El link vive **24 h**: el cupo se guarda 30 min como con MP; un pago posterior crea la reserva y
    alerta para verificar el lugar (decisión del 2026-11-29). Se vigila ~26 h.
  - Un reintegro o contracargo hecho en el portal de Payway sobre una orden ya cobrada **no se
    detecta**: hay que reflejarlo a mano.
  - En producción desde el 2026-11-30 (`PAYWAY_MODE=live`), probado con una compra real como respaldo
    y su reintegro total. Sin cuotas (solo 1 pago). Sin probar con plata real: rechazo, reintegro
    parcial o de otro día, y tarjeta extranjera.
- **Efectivo** no es un interruptor global: es un permiso por vendedor (`sellers.is_permanent`).

## Número de reserva (#1042)

- Cada orden tiene un **número de reserva** correlativo desde 1000 (`orders.order_number`, migr. 078): es la forma de nombrarla
  de palabra (admin, recomendador, cliente, asistente). Lo asigna la base sola al crear la orden (secuencia); las órdenes
  anteriores recibieron el suyo por orden de creación (la más vieja es la #1000). Puede haber saltos: identifica, no cuenta.
- **No reemplaza al UUID** (`public_id`): ése sigue siendo la referencia con Mercado Pago/Nautt/Payway, el link y el QR del
  voucher y la URL del detalle. Como el número es correlativo y adivinable, **ninguna ruta pública lo acepta como acceso**: es
  solo una etiqueta (un test del escenario `numero-reserva` lo exige).
- Se ve en: listados y detalle del admin (buscable con `#1042` o `1042`), archivo, portal del recomendador, confirmaciones de
  reserva, página de pago PIX, verificación del voucher, el voucher PDF (y el nombre del archivo) y todos los mails
  (fila "N° de reserva"; la "Referencia" larga queda debajo). El CSV de órdenes trae la columna `order_number`.
- El asistente identifica las órdenes por número (`buscar_ordenes` y `detalle_orden` aceptan `#1042`; el código corto sigue valiendo).

## Estados de orden (`order_status`)

`pending` → `paid` | `failed` | `cancelled` | `refunded` | `expired`

- Una orden en efectivo creada por un vendedor queda `pending` hasta que confirma el cobro. Si no lo
  confirma en **12 h** (hasta el 2026-12-19 eran 24 h), pasa a `expired` ("Caducada"). Lo hace un barrido cada 15 min
  (`expireOrders.ts`).
  Al caducar se avisa **por mail a las tres partes** (cliente, recomendador y admin), y los mails de "falta el
  pago" dicen el plazo de 12 h. Una reserva que el admin reactiva (Pendiente) tiene otras 12 h desde ese momento. **Transición:** las reservas (y ampliaciones) que ya estaban pendientes cuando se aplicó el cambio conservan sus 24 h; el momento del cambio queda en el ajuste `cash_expiry_12h_since` (migración 084) y `cashExpiryHours` / el barrido de `expireOrders.ts` lo usan. **Aviso previo:** a 3 h de caducar, el recomendador recibe un aviso en el portal y un push ("Reserva por caducar"), una sola vez por reserva (`cash_expiry_reminder_sent` en el historial).
- **Efectivo: los mails al cliente no muestran importes** (el recomendador cobra el monto que define; lo único
  que vale es el neto que rinde). Al recomendador le dicen qué hacer ("devolvele al pasajero la diferencia",
  "cobrá el nuevo importe") y su neto a rendir. "Este email es tu entrada" y el voucher salen **solo con la reserva
  pagada**: una reserva pendiente que se modifica recibe el aviso de que todavía no es una entrada.
- **Ampliar una reserva en efectivo todavía sin cobrar** se puede (el recomendador suele cobrar todo junto), pero
  son **dos cobros separados**: la ampliación se cobra recién cuando la reserva original ya está cobrada
  (`applyAddonPayment`). Para el recomendador, desde el 2026-12-19, hay **un solo botón** cuando la reserva y su ampliación están
  sin cobrar: "Confirmar cobro de todo" (`collect_addons` en `POST /api/seller/me/orders/:id/collect`). Cobra primero la reserva y
  enseguida la ampliación (cada una con su evento en el histórico), manda **un solo juego de mails** con la reserva ya completa y,
  si la ampliación no se puede aplicar, la reserva igual queda cobrada y se avisa. Con la reserva ya cobrada queda solo el botón de
  la ampliación. El detalle de la orden del admin separa "Reserva original" y cada ampliación con su
  estado. Una venta en efectivo se marca pagada con "Confirmar cobro", no con el selector de estado.
- **Registro de mails:** cada mail ligado a una orden queda en su historial (`email_sent` / `email_failed`, con a
  quién iba —cliente, recomendador o admin—, el asunto y el motivo si falló; nunca la dirección). Lo ve el admin
  en el histórico de la orden; el recomendador no. Un mail fallido figura en los eventos a revisar del asistente.
  **Entrega (webhook de Resend):** "enviado" solo significa que Resend lo aceptó. Resend avisa después si **se entregó**, **rebotó**, el destinatario lo **marcó como spam** o quedó **demorado**: cada aviso se suma al historial de la orden (el admin lo ve, el recomendador no) y un rebote, queja o falla le llega al admin por mail `[URGENTE] Mail que no llegó` (sin la dirección del destinatario). También cubre los mails sin reserva (invitación, recuperación de contraseña). Los rebotes y quejas figuran en los eventos a revisar del asistente.
- "Notificar al cliente" destildado solo apaga el mail al cliente: el admin y el recomendador siempre reciben el suyo.
- Las órdenes MP y PIX abandonadas también caducan, pero **antes se re-consulta el estado real del
  pago**. Nunca se caduca un pago legítimo (uno en revisión retiene la orden; solo rechazos, no).
- El **link de tarjeta** del portal y del panel vence a las 3 h, igual que la reserva
  (`paymentWindows.ts`). Un intento rechazado la deja **pendiente y con su cupo**: se puede reintentar.
- Si el dinero se devuelve **desde el proveedor** (contracargo o reintegro hecho en su panel), la
  reserva se anula, sale alerta al admin, se avisa al vendedor y una comisión ya liquidada queda
  registrada para descontarla.
- Una reserva temporal con un pago **en revisión** no se borra hasta 72 h.
- El cupo se congela durante el checkout con `checkout_holds`, que se reconcilian y purgan
  (`expireHolds.ts`).
- **Cupo ocupado** = pax de órdenes `paid`/`pending` + ampliaciones `pending` + holds vigentes
  (`option_booked_pax`, migr. 036). El calendario público, el checkout y el admin usan esa misma
  cuenta. Todo lo que **vuelve a ocupar** cupo pasa por el lock `checkAvailabilityTxLocked`: crear
  una orden, un hold o una ampliación, reprogramar, revivir un hold vencido (`reserveExpiredHold`)
  y que el admin reactive una orden cerrada.
- Una fecha está abierta si opera **la casa Y el tier** (`operatingDayLogic.ts`), en el calendario,
  en todas las vías de venta y al reprogramar.
- **Ventana de venta** (`bookingWindowLogic.ts`, `bookingWindowError`): el horizonte de meses rige
  para todas las vías (checkout, portal, carga del admin, reprogramación). El horario límite del
  mismo día rige para el checkout y el portal del recomendador; el admin no lo tiene (carga tarde a
  propósito).
- **Show ya pasado** (terminado el día en Buenos Aires, `orderChangeLogic.ts`): el recomendador no
  puede reducir, ampliar, cancelar (ni por el link del email), reprogramar, cambiar el hotel ni
  cancelar ampliaciones de esa reserva; sí confirmar cobros. El admin sí puede corregirla.
- La **ventana de modificación** (anticipación mínima) rige también para las ampliaciones, del admin
  y del recomendador, y la aplica el servidor.
- Reducir una reserva en efectivo **todavía no cobrada** no anota devolución ni le pide al cliente
  que reclame plata: solo baja lo que falta cobrar (si hubo ampliaciones ya cobradas, se devuelve
  únicamente lo que exceda).
- **"Hoy" es el día de Buenos Aires** en la web y en el servidor (también después de las 21 h).
- Se puede reducir **sin devolución**: quitar un infante o dar de baja un traslado incluido. No se
  llama a la pasarela ni se habla de reintegro.
- Una orden **pagada online** no se cierra con un cambio de estado manual (409 `REFUND_REQUIRED`):
  se reintegra. Solo se puede si el admin confirma que el dinero ya se devolvió por fuera y anota
  el motivo (queda `sin_reintegro_confirmado` en el historial).
- Al cerrarse una orden (cancelada, caducada, fallida o reintegrada) se cancelan sus ampliaciones pendientes. Si igual se cobra una con tarjeta, no se
  suma: alerta [URGENTE] al admin.
- **Cambio de estado a mano** (reglas del 26/12/2026, escenario `auditoria-cascada`): "Fallida" sobre una reserva vigente avisa a las tres partes igual que
  "Cancelada"; una **reintegrada no cambia más de estado** (se carga una reserva nueva); reactivar saca la orden del Archivo, borra los datos de la cancelación y
  le da el plazo completo otra vez (12 h efectivo, 3 h tarjeta, 1 h PIX); la nota se suma a las notas internas, nunca las reemplaza.
- **Archivar no salda:** una venta archivada sin rendir o sin liquidar sigue en la lista de pendientes de la ficha del recomendador.
- **Borrado definitivo (2026-12-16, `orderDeleteLogic.ts`, `POST /api/admin/orders/:id/delete`):** solo `super_admin` y `admin` (el Operador
  no). Pensado para limpiar órdenes de prueba de los primeros clientes y, de paso, poder borrar recomendadores que tenían una venta.
  Irreversible: se lleva ítems, atribución (comisión/liquidación), ampliaciones, links de acción, reclamos y los avisos del
  recomendador sobre esa orden; el cupo se libera solo. **Exige motivo** (≥5 letras). Si hay dinero online sin devolver (pagada con
  tarjeta/PIX, o ampliación pagada) pide `REFUND_REQUIRED`: se reintegra antes o se confirma que ya se devolvió por fuera. Si la
  venta ya está saldada (neto rendido o comisión pagada) pide `SETTLED_CONFIRM_REQUIRED`. Único rastro: evento
  `order_deleted_by_admin` en `payment_events` (quién, cuándo, motivo, número, estado, monto, código del recomendador; sin datos del
  cliente). También en lote desde la ficha de un recomendador (`POST /api/admin/orders/bulk-delete`; la lista de la ficha usa `include_archived=true` + `ref` y así muestra también las archivadas; ni la lista general ni el Archivo ofrecen borrar), hasta 100, una transacción: si una está bloqueada no se borra
  ninguna). Lo normal sigue siendo archivar.
- Las órdenes canceladas, reintegradas, caducadas o fallidas se auto-archivan tras N días
  (`autoArchiveOrders.ts`). El vendedor puede restaurarlas.
- Los webhooks son **idempotentes**: un webhook que llega para una orden ya en estado terminal se
  ignora y se registra en `logPaymentEvent`.
- **Cada intento de pago es un pago distinto** (MP: un id por intento; PIX: un uuid de Nautt por QR),
  todos con la misma referencia. Una orden **pagada solo cambia por eventos de SU MISMO pago**
  (reintegro o contracargo). Un intento rechazado que llega tarde o un cupón que vence se ignoran;
  un **segundo pago aprobado es un doble cobro**: no pisa el primero y dispara la alerta
  [URGENTE] al admin. Regla en `paymentTransitionLogic.ts` (con tests); no la saltees con un
  `UPDATE` directo.
- **Pago que llega sobre una "Fallida"** (26/12/2026): si la fecha todavía tiene lugar, la reserva se confirma y sale del Archivo; si no,
  no se reabre y sale alerta [URGENTE] para devolver el pago. Antes volvía a "Pagada" sin mirar el cupo.
- **Devolución nuestra que agota el pago original** (ampliar con otro pago y después reducir): el aviso de MP por ese reintegro **no
  anula** la reserva, que sigue pagada por la ampliación, y el reintegro total devuelve solo lo que queda en cada pago
  (`originalPaymentReturned` en `refundLogic.ts`).
- **Ampliación pagada dos veces** (mismo link): alerta [URGENTE] de doble cobro, igual que con una reserva.
- Regenerar el link de MP o el QR de PIX **solo si el anterior venció** y no hay un pago aprobado o
  en curso. La página de retorno re-consulta varias veces antes de ofrecer "pagar de nuevo".
- MP **no acepta Rapipago, Pago Fácil ni cajero** (`excluded_payment_types: ticket, atm`), por
  decisión del 2026-11-28: el cupón tarda días y la reserva temporal vence a los 30 min.
- Los **addons** (ampliaciones) tienen sus propios estados: `pending`, `paid`, `expired` y
  `cancelled`.

## Producto

- Casa → tiers/servicios (`product_options`) con precios de adulto, menor e infante, cada uno con su
  etiqueta de edad (`accepts_children` y `*_age_label`).
- **Traslado** opcional al hotel, con precio por zona:
  - Palermo tiene su propio precio (`transfer_price_usd_palermo`); el resto de las zonas usa el
    precio general.
  - El **neto** del traslado también varía por zona (migr. 066 y 067).
  - **Los hoteles de retiro los edita el admin** (desde el 2026-12-20, tabla `hotels`, migr. 086; pantalla **Hoteles** del panel): nombre, dirección y zona (San Telmo, Puerto Madero, Palermo, Retiro, Recoleta, Centro). Ya no es una lista fija en el código. La **tarifa** sigue saliendo de la zona: Palermo tiene la suya y el resto usa la general. **Desactivar** un hotel deja de ofrecerlo pero las reservas que lo tienen conservan su zona; **eliminar** solo se puede si ninguna reserva, ampliación o cupo en espera lo guardó. Cambiar el nombre o la dirección de un hotel hace que las reservas viejas, que guardan el texto anterior, dejen de reconocer su zona. El servidor lee la lista de la base (en memoria, se recarga al cambiar y cada minuto); `hotelsList.ts` es solo la semilla para tests. Solo `super_admin` y `admin` editan; el Operador consulta. Carga inicial: listado de Sergio (243 hoteles; el viejo se conserva desactivado solo donde alguna reserva lo usa).
  - Con traslado (también el incluido) el **hotel de retiro es obligatorio**, en todas las vías de
    venta y al activarlo en una ampliación. Si no lo necesita, se indica "sin traslado".
  - La **zona la decide el hotel**, no el navegador (`transferZoneLogic.ts`; la lista de hoteles del
    servidor es copia de la de la web y un test exige que coincidan). La web pública solo acepta
    hoteles de la lista.
  - **Cambiar el hotel no toca el precio.** Si el nuevo es de otra zona con otra tarifa, el
    recomendador no puede (se lo pide al admin) y el admin lo confirma viendo la diferencia; para
    cobrarla o devolverla, quita el traslado y lo vuelve a sumar.
- ⚠️ La migración `067_backfill_child_price_placeholder` cargó **precios de menor FAKE** (50 % del
  precio de adulto). Hay que revisarlos casa por casa en el admin.

## Asistente IA del admin (fase 1, solo lectura)

- Chat con botón flotante en el panel, **solo para `super_admin` y `admin`**. Arranca con un **menú por
  temas** (tickets, estadísticas, órdenes, disponibilidad, recomendadores, productos, guías;
  `apps/web/src/lib/assistantMenu.ts`),
  que se reabre con ☰. Si cambia una pantalla o función que el menú menciona, actualizalo. Corre en Claude Managed
  Agents (Anthropic corre el loop; las consultas las ejecuta NUESTRA API).
- **Enlaces a las pantallas** (muy importante para Agus): cuando nombra un lugar, una orden, un
  recomendador o una casa, deja un enlace que lleva ahí y cierra el chat. Rutas en
  `assistant/panelRoutes.ts` (lo que conoce el agente) y `apps/web/src/lib/panelLinks.ts` (lista blanca:
  solo eso se puede cliquear); los datos traen su `enlace`. **Si agregás o movés una pantalla, pestaña o
  sección, actualizá las dos** (`panelLinks.test.ts` falla si no coinciden con la app).
- **Solo lectura de verdad:** cada consulta corre en una transacción `READ ONLY` con timeout de 5 s
  (`assistant/readOnly.ts`): Postgres rechaza cualquier escritura, diga lo que diga el modelo. No
  reintegra, no modifica órdenes ni precios: si le piden una acción, explica cómo hacerla en el panel.
- Herramientas armadas, no SQL libre (`assistant/tools.ts`): resumen del negocio, buscar órdenes,
  detalle de una orden con su historial, cupos de una fecha, situación de un recomendador, eventos a
  revisar y estado del sistema. Los datos que devuelven salen sin secretos (`sanitizePayload`).
- **Ve todos los datos del negocio** con `consultar_datos`: el modelo elige conjunto, columnas, filtros,
  agrupación y orden, y solo se aceptan las columnas declaradas en `assistant/datasets.ts` (lista
  blanca; el SQL lo arma `dataQuery.ts`). Quedan afuera a propósito PINs, tokens, documentos de
  clientes, links de pago y avisos crudos de los proveedores. Los usuarios admin, solo para
  `super_admin`. **Si agregás una tabla o un dato que el admin ve en el panel, sumalo ahí.**
- **Lee el código real (solo lectura):** si hay `ASSISTANT_GITHUB_TOKEN`, cada conversación monta el repo
  en la rama desplegada (`ASSISTANT_REPO_BRANCH`: `develop` en develop, `main` en prod). El agente tiene
  solo leer, buscar archivos y buscar texto: sin bash, sin editar, sin web. El token lo inyecta un
  proxy de Anthropic y nunca entra al contenedor. Explica con palabras cómo funciona hoy y por qué
  pasa cada cosa, y avisa si el código y este archivo no coinciden. Token: fine-grained con SOLO
  "Contents: Read" de este repo.
- **Nunca muestra código ni archivos, aunque se lo pidan** (regla de Agus): ni código, pseudocódigo,
  sintaxis, consultas, rutas, nombres de archivos ni nombres internos. Está en sus instrucciones y
  además la API filtra la respuesta (`assistant/outputGuard.ts`).
- Su conocimiento es `funcional.md` (fuente principal) + ESTE archivo: el prompt se arma con los dos y los riesgos abiertos al correr
  `npm --workspace api run asistente:setup`. **Si cambia este archivo, hay que volver a correrlo** en
  develop y en prod (cada uno con su key y sus IDs) para que el asistente lo sepa.
- Límites: tope de gasto por conversación (`ASSISTANT_SESSION_BUDGET_USD`, default USD 3, lo hace
  cumplir la plataforma) y preguntas por admin por día (`ASSISTANT_DAILY_QUESTIONS`, default 60).
  Cada pregunta y cada consulta queda en `assistant_log` (migr. 072).
- Cada conversación queda fijada a la versión del asistente con la que nació: si el asistente se
  actualizó, la próxima pregunta abre una conversación nueva y lo avisa en el chat. Si un turno se
  cortó a la mitad (deploy, reinicio), la conversación se destraba sola con el mensaje siguiente.
- **Analista funcional:** ante una falla o un pedido, investiga (datos y código) y arma un ticket con
  `armar_ticket` (formato fijo en `assistant/ticket.ts`). El admin lo lee y decide: **"Subir a Trello"**
  (pide confirmación) o copiarlo. No incluye datos personales de clientes. Responde corto (~120 palabras).
- **Subir a Trello** es lo único que sale hacia afuera y lo hace el admin con el botón: el agente no
  puede. El contenido se vuelve a leer de la conversación (no lo manda el navegador), cada ticket se
  sube una sola vez (`assistant_tickets`, migr. 073 y 074: quién, cuándo, link e identificador).
- Cada tarjeta recibe un **identificador** (`BUG-12`, `MEJORA-13`, `FEATURE-14`: el número que le da
  Trello en el tablero) en su título; el admin lo ve al subirla. Los tickets son **cortos** a propósito
  (qué pasa, por qué, qué hacer y dónde, listo cuando). Variables `TRELLO_API_KEY`,
  `TRELLO_TOKEN`, `TRELLO_LIST_ID`; sin las tres, el botón no aparece.
- **Consulta el tablero** (`consultar_tablero`, `assistant/trelloBoard.ts`): estado, descripción y
  comentarios de los tickets, y antes de armar uno revisa si ya existe. Solo lecturas y solo del tablero
  de la lista configurada; no mueve, comenta ni archiva. Los admins leen todo lo que se escriba ahí,
  incluidos los comentarios de los devs.
- Fase 3 (pendiente): acciones sobre la app propuestas por el asistente que el admin confirma.

## Glosario rápido

- **Neto**: lo que la casa o la plataforma se queda. En efectivo es lo que el vendedor nos rinde.
- **Rendir / liquidar**: saldar la deuda entre vendedor y plataforma.
- **Reintegro**: el total devuelve el pago original **y cada ampliación pagada por link** (otro pago
  de MP, cada uno con su clave de idempotencia). El parcial manual sale solo del pago original:
  su tope es el total menos las ampliaciones (`planRefund` en `refundLogic.ts`). PIX se reintegra a
  mano desde Nautt.
- **Ampliación / reducción**: modificar una reserva ya creada (`orderIncrease.ts`,
  `orderReduction.ts`, `orderAddon.ts`). Son simétricas: sumar y quitar los mismos pasajeros
  deja la orden igual (tests en `api/tests/orderModifications.test.ts`).
  - Precios congelados de la orden. Un traslado ya activo se extiende solo a los pax nuevos, al
    precio por pax ya cobrado, aunque la casa haya cambiado después el `transfer_mode` del tier.
  - El total de la orden se mueve por **delta**: la ampliación suma exactamente lo cobrado y la
    reducción resta exactamente lo reintegrado, de `orders.total_usd` (lo cobrado), no del
    subtotal. Así un reintegro parcial manual previo no se pierde. La comisión online es el %
    congelado sobre ese total; en efectivo, el neto se mueve según el neto por persona
    guardado en la orden.
  - Con una **ampliación pendiente** no se puede reducir ni crear otra (`PendingAddonError`, 409).
  - **Fecha + pasajeros en la misma acción:** van en un solo pedido (`new_date`) y en una sola
    transacción (`repos/reschedule.ts`); con reintegro, la fecha se valida antes de devolver plata. La
    anticipación mínima se mide sobre la fecha actual. Orden de locks: cupo de la fecha → fila.
  - Anular o caducar una ampliación pendiente avisa (`services/addonClosed.ts`).
  - El link de MP de una ampliación vence a las 3 h, igual que su cupo, también si el cliente tuvo intentos rechazados (solo un pago en revisión la conserva). Si igual se cobra una
    ampliación caducada, o el cargo ya no coincide con la orden, no se fusiona sola: alerta
    [URGENTE] al admin.
  - El reintegro de una reducción por MP sale del pago original: su tope es el total menos las
    ampliaciones pagadas aparte. Usa la misma clave de idempotencia que el reintegro parcial.
- **Hold**: reserva temporal de cupo mientras el cliente paga.
- **Voucher**: PDF que recibe el cliente (`voucherPdf.ts`).
