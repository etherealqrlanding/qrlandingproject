# Manual funcional — Tango QR

Cómo funciona la aplicación, área por área, en lenguaje de negocio. Lo lee el asistente IA del panel
(es parte de su prompt) y sirve a cualquier dev para entender el sistema sin leer código. Las reglas
de fondo (comisiones, congelamiento, estados) están en `negocio.md`; acá está el "qué ve y qué puede
hacer cada uno". Al final de cada sección, **Dónde mirar** dice dónde validar en el código.

**Mantenerlo al día:** si un cambio toca un área, se actualiza su sección en el mismo commit y se
vuelve a correr `npm --workspace api run asistente:setup` en cada entorno.

---

## 1. Quién usa qué

| Quién | Dónde entra | Qué hace |
|---|---|---|
| **Cliente (turista)** | Landing pública, sin cuenta | Elige show, fecha y pasajeros, paga con tarjeta (Mercado Pago) o PIX |
| **Recomendador** | Portal `/seller` con usuario y contraseña | Comparte su QR, carga reservas, cobra en efectivo, ve sus ventas y liquidaciones |
| **Persona del equipo del recomendador** | No tiene usuario: firma con un PIN en el portal del recomendador | Carga y cobra ventas a nombre del recomendador (trazabilidad interna) |
| **Admin interno** | Panel `/admin` | Todo: catálogo, cupos, órdenes, recomendadores, liquidaciones, configuración |

Roles del panel: **super_admin** (todo, incluido administrar admins y blanquear PINs), **admin** (todo
lo operativo, incluido el asistente IA y la configuración de emails) y **operator** (consulta todo y solo
cambia estados de órdenes: cambio de estado, cobro en efectivo, sincronizar el pago y archivar. No
reintegra, no modifica reservas, no cambia precios, dólar, configuración ni recomendadores, y no puede
cerrar una orden sin reintegro ni una venta ya saldada).

**Contraseñas y acceso** (admin y recomendadores, mismo comportamiento): "¿Olvidaste tu contraseña?" manda un link por
email que **sirve una sola vez y dura 1 hora**. El mail lleva a una pantalla de Tango QR con un botón **Continuar**: el link se consume recién al apretarlo, así los antivirus y servicios de correo que "abren" los links para revisarlos no lo gastan; la respuesta es siempre la misma exista o no el email (no se puede averiguar
quién está registrado) y no se manda más de un mail por casilla por minuto. Si el link venció o ya se usó, la pantalla lo
explica y deja pedir uno nuevo en el momento. Al guardar una contraseña nueva (mínimo 8 caracteres) se cierran las sesiones
abiertas en otros dispositivos. Los errores de acceso salen en español ("Email o contraseña incorrectos"). Un recomendador
solo recibe el link si su email de contacto coincide con el de su cuenta de acceso (reenviar la invitación desde el panel lo
sincroniza). Los PIN del equipo tienen su propio reseteo por link, aparte de la contraseña.

**Dónde mirar:** `apps/web/src/pages/admin/AdminLogin.tsx`, `pages/seller/SellerLogin.tsx`, `lib/authHashTokens.ts`,
`lib/authMessages.ts`, `api/src/routes/admin/index.ts` y `routes/seller/index.ts` (forgot-password), `services/resetThrottleLogic.ts`.

---

## 2. Venta pública (landing y checkout)

- Toda venta pública necesita un **recomendador**: llega por el QR o por su **alias** (`tangoqr.net/foco.toro`, que el
  recomendador le dice al cliente) o por su código de siempre (`?ref=CODIGO`, los QR ya impresos siguen andando), y queda
  guardado en el navegador 30 días. Sin un alias o código válido no se puede comprar: el muro de acceso acepta cualquiera de los dos.
- El cliente elige casa → servicio (tier) → fecha en el calendario → adultos, menores e infantes →
  traslado (si el tier lo ofrece) → datos personales (la nacionalidad es obligatoria) y acepta los
  términos.
- **Servicios en acordeón** (página de cada casa y Catálogo del recomendador, desde el 26/12/2026): cada servicio se ve cerrado, con el logo de la casa, el nombre y el precio de adulto y de menor (en el Catálogo, también el % de incentivo); al tocarlo se despliega con toda su información. Pueden quedar **dos abiertos a la vez** para compararlos: al abrir el tercero se cierra el que lleva más tiempo abierto. Viniendo de elegir un servicio en la home, llega ya abierto; una casa con un solo servicio lo muestra abierto. Cerrar una tarjeta no borra lo cargado; abrir o elegir otro servicio sí empieza de cero. Si se toca "Reservar" sin fecha, la tarjeta elegida se abre sola y muestra qué falta. En Nueva reserva y en la carga del admin los servicios siguen siempre desplegados. Regla en `apps/web/src/lib/openCards.ts`.
- **La tarjeta de cada servicio arma la reserva:** ahí mismo elige pasajeros, fecha y, si quiere traslado, el hotel y la
  habitación. Debajo del total está el botón **"Continuar con la reserva"**, con un aviso de qué falta ("Elegí la fecha…",
  "Elegí tu hotel…") que pasa a "¡Listo!" cuando está todo. Lo elegido llega ya cargado al formulario final, donde solo
  se completan los datos personales y el medio de pago. En la home, la primera visita ve un cartel que señala el
  buscador de casas ("Empezá acá"). Las tarjetas muestran las fotos de la casa pasando, en lugar del logo.
- **En el celular**, al tocar la fecha de la tarjeta el calendario se abre **centrado en una ventana** (con fondo oscuro, X para cerrar y el "atrás" del celular), no suelto dentro de la tarjeta. Al elegir un servicio (desde el selector de la home o tocando otra tarjeta), la página lleva la tarjeta justo debajo del menú y la mantiene ahí aunque la página termine de acomodarse (`lib/scrollToTarget.ts`).
- **Reservar sin fecha** (desde "Tu elección" o la barra "Reservar" fija del celular): no se abre el calendario solo. La pantalla lleva hasta el aviso rojo "falta la fecha" de la tarjeta del servicio y recién ahí la persona toca el campo y abre el calendario. La barra fija del celular va pegada a la navegación inferior y es compacta.
- **El calendario** muestra solo fechas vendibles: que la casa Y el servicio operen ese día de la
  semana, que no esté cerrada a mano, dentro del horizonte de venta (por defecto 3 meses) y, para hoy,
  antes del horario límite. "Quedan pocos" aparece por debajo del umbral del servicio; el número exacto
  solo si el admin lo habilitó. Cuenta como ocupado lo pagado, lo pendiente, las ampliaciones
  pendientes y los **cupos en espera** (reservas temporales).
- **Precios:** en USD. Menores con su precio (si el tier no tiene precio de menor, no se pueden sumar
  menores). Infantes no pagan entrada ni ocupan cupo, pero sí pagan traslado si el grupo lo lleva con
  costo. Traslado: todo o nada para el grupo; Palermo puede tener su propio precio. Si se lleva
  traslado (también el incluido en el precio) **hay que elegir el hotel** para poder reservar; quien
  no lo necesita lo indica. Vale igual en la web, el portal y la carga del admin.
- **Hoteles de retiro (admin → Hoteles):** el admin agrega, edita, desactiva y elimina hoteles (nombre, dirección y zona) con buscador y filtros por zona y estado; el cambio llega a la web y al portal en menos de 1 minuto. Palermo tiene tarifa de traslado propia, el resto de las zonas usa la general. Un hotel desactivado ya no se ofrece, pero las reservas que lo tienen no cambian; uno que alguna reserva guardó no se puede eliminar (se desactiva). El Operador solo mira.
- **Listado de hoteles:** la página de la casa solo explica el traslado (no tiene el listado, para que nadie lo mire antes de
  elegir servicio). El listado vive en el selector de hotel de cada tarjeta/reserva, con botones por barrio (Todos, San Telmo,
  Puerto Madero, Palermo, Retiro, Recoleta, Centro) que filtran la lista, además del buscador. **En el celular** el selector se abre a pantalla completa (como el de casas): buscador arriba, barrios en una sola fila que se desliza y la lista compacta ocupando todo el alto, que se acomoda al teclado del navegador.
- **Tarjeta (Mercado Pago):** se cobra en ARS al dólar del día con el markup del admin. Al ir a pagar
  se crea un **cupo en espera de 30 minutos** (el link vence junto con él). No se aceptan Rapipago,
  Pago Fácil ni cajero. La orden recién se crea cuando el pago se confirma.
- **PIX (Nautt):** se cobra en reales con un QR que dura unos 30 minutos. Igual que la tarjeta: cupo en
  espera hasta que se confirma.
- **Sin conexión:** si la web no puede hablar con el servidor, dice que no pudo conectar y reintenta
  sola; el comprobante que abre la casa avisa que es la conexión (no que la reserva no exista), y la
  vuelta del pago no dice "confirmada" hasta comprobarlo.
- **Tarjetas que se despliegan o se eligen** (catálogo y reservas del recomendador, incluidas las tarjetas de cada servicio —al tocarlas quedan con borde dorado—, liquidaciones, ayuda y preguntas frecuentes y, en el panel, cupos en espera, productos, servicios, menús, comisiones y la reserva que carga el admin). Al abrir una, la pantalla la lleva arriba de todo y la mantiene ahí, en el celular y en la computadora (`revealCard` en `lib/scrollToTarget.ts`). **Las listas de órdenes (órdenes, archivo y ventas de la ficha del recomendador) no se mueven al abrir una fila.**
- **Confirmación de cada acción:** al guardar, eliminar, archivar, restaurar, cobrar, liquidar o modificar, aparece arriba un
  cartel verde que dice qué se hizo ("Orden archivada", "Cobro confirmado"), qué más pasó o cómo seguir ("queda en el
  Archivo y se puede restaurar", "el recomendador recibe un aviso") y, a veces, un botón para ir ahí ("Ver archivo"). Se va
  solo a los pocos segundos; con el mouse encima se queda.
- **Errores siempre a la vista:** si algo no se pudo hacer (falta un dato, no se puede borrar, no hay cupo), la pantalla
  se desplaza sola hasta el mensaje que explica por qué, en la web, el portal y el panel.
- **Formato de montos (todo el sitio, mails, avisos del portal y asistente):** coma para los decimales y punto para los miles, en todos los idiomas. Dólares con dos decimales cuando el monto no es entero ("USD 51,50", "USD 1.250"), pesos al peso entero ("ARS 85.233"), reales "R$ 123,45" y porcentajes con coma ("12,5%"). Una sola función (`formatAmount` en `apps/web/src/lib/formato.ts`, con copia en `api/src/services/moneyFormat.ts`; un test exige que coincidan): nunca formatear un monto con `toFixed` ni `toLocaleString` a mano.
- **Idioma:** el sitio se abre siempre en **español**, sin importar el idioma del navegador. El cliente
  lo cambia con el selector ES/EN/PT y esa elección se recuerda en sus próximas visitas. Un link con
  `?lng=en` o `?lng=pt` abre directo en ese idioma.
- **En el celular**, "atrás" cierra la ventana abierta (compra, modificar, carga, filtros) sin salir de la
  página. Las fechas se muestran como día/mes/año en pantallas, emails, avisos y comprobante.
- **Página de retorno:** después de pagar, la página consulta varias veces el estado real antes de
  decidir. Solo ofrece "pagar de nuevo" si el pago falló o el link venció, y nunca si ya hay un pago en
  curso (para no cobrar dos veces).
- **Voucher:** el cliente recibe un PDF con su reserva y un link de verificación.

**Dónde mirar:** `api/src/routes/checkout.ts`, `api/src/services/bookingTotalsLogic.ts`,
`bookingWindowLogic.ts`, `operatingDayLogic.ts`, `apps/web/src/pages/CheckoutReturn.tsx`.

---

## 3. Cupos y cupos en espera

- Cada servicio tiene una **capacidad por día** (editable por fecha en "Cupos" → "Cupo por fecha", y
  en lote). Se puede **cerrar una fecha** a mano.
- **Ocupado = pagadas + pendientes + ampliaciones pendientes + cupos en espera vigentes.** Es la misma
  cuenta en el calendario, el checkout, el portal y el panel.
- **Cupos en espera** (pantalla del admin): las reservas temporales de clientes pagando ahora mismo con
  tarjeta o PIX. Duran lo que dura el link o el QR. Si vencen, liberan el lugar; si el cliente vuelve
  a intentar pagar, se vuelve a reservar el lugar **solo si sigue libre**.
- Si un pago se aprueba DESPUÉS de que venció su cupo en espera, la orden se crea igual (el cliente
  pagó) pero sale una **alerta [URGENTE]** al admin: ese lugar pudo haberse vendido a otro.
- **Nunca se sobrevende:** crear una orden, un cupo en espera, una ampliación, reprogramar o reactivar
  una orden cerrada verifica el cupo de forma atómica (dos ventas simultáneas por el último lugar no
  pueden pasar las dos).
- **Horario límite** (Cupos → "Horario límite de reservas"): pasada esa hora no se vende para hoy, ni
  en la web ni desde el portal. El admin sí puede cargar fuera de horario.
- **Horizonte de venta** (Cupos → "Horizonte de venta"): hasta cuántos meses adelante se vende. Rige
  para todos, incluido el admin y las reprogramaciones.

**Dónde mirar:** `api/src/repos/availability.ts`, `api/src/repos/checkoutHolds.ts`,
`api/src/services/expireHolds.ts`, `apps/web/src/pages/admin/BulkCapacityPage.tsx`, `HoldsList.tsx`.

---

## 4. Órdenes y sus estados

| Estado | Qué significa |
|---|---|
| **Pendiente** | Efectivo sin cobrar todavía, o link de pago enviado sin pagar |
| **Pagada** | Cobrada (tarjeta, PIX o efectivo confirmado) |
| **Fallida** | El pago fue rechazado |
| **Cancelada** | La canceló el admin o el recomendador |
| **Reintegrada** | Se devolvió el dinero completo |
| **Caducada** | Efectivo no cobrado en 12 h, o link/QR abandonado sin pago |

- **Número de reserva:** cada reserva tiene un número corto (`#1042`) que se ve en pantallas, mails y voucher; para encontrar una
  reserva se busca por ese número en Órdenes (o se lo pide al asistente). Es solo una etiqueta para entenderse: el código largo
  sigue siendo la referencia técnica y el número no da acceso a nada.
- **Tocar una orden abre su detalle; marcarla (para archivar, borrar o liquidar) es solo con su casilla.** Vale en la lista de Órdenes del panel (fila de la tabla y tarjeta del celular) y en las ventas de la ficha de cada recomendador. Al marcar, aparece abajo una barra dorada con "Deseleccionar todo" y "Archivar".
- **Pantalla Órdenes:** lista con filtros por estado, medio, fecha y recomendador; el detalle muestra
  pasajeros, montos, recomendador y su comisión/liquidación, ampliaciones e **historial de eventos**
  (cada pago, aviso del gateway, modificación y cambio de estado, con fecha).
- **Cambio de estado manual:** el admin puede cambiar el estado desde el detalle, con reglas:
  - si el recomendador **ya rindió el neto** o **ya cobró la comisión** de esa venta, pide confirmar y
    escribir el motivo, y queda en el historial como "Ajustar a mano";
  - una orden **pagada online** (tarjeta o PIX) no se puede cancelar así: hay que **Reintegrar**
    (tarjeta) o devolver desde Nautt (PIX). Solo se permite cerrarla sin reintegro si el admin confirma
    que el dinero ya se devolvió por fuera y **escribe el motivo** (queda en el historial);
  - **reactivar** una orden cancelada, caducada o fallida vuelve a ocupar cupo: si no hay lugar, no deja. Si estaba archivada vuelve a Órdenes, y tiene un plazo nuevo para pagarse;
  - una orden **reintegrada** ya no cambia de estado (el panel no muestra esa opción): si el pasajero quiere viajar, se carga una reserva nueva;
  - marcarla **Fallida** avisa al cliente, al recomendador y al admin y anula la ampliación pendiente, igual que cancelarla;
  - la **nota** que se escribe se agrega a las notas internas anteriores, con fecha.
- **Una orden pagada solo cambia por su propio pago.** Un intento rechazado que llega tarde o un pago
  viejo no la tocan. Un **segundo pago aprobado** para la misma reserva es un **doble cobro**: no pisa
  el primero y dispara una alerta [URGENTE] para devolverlo.
- **Pago tardío sobre una "Fallida":** si el cliente paga el link después de que la marcaste Fallida, la reserva se confirma sola solo si la fecha todavía tiene lugar (y vuelve a Órdenes si estaba archivada). Si el lugar ya se vendió, queda Fallida y llega una alerta [URGENTE] para devolver el pago.
- **Links del portal y del panel:** el de tarjeta vence a las 3 horas, igual que la reserva. Si la
  tarjeta es rechazada, la reserva sigue pendiente con su lugar y el cliente puede reintentar. El QR de
  PIX dura unos 30 minutos y el cliente puede generar otro desde el mismo link.
- **Devoluciones hechas fuera del panel** (contracargo o reintegro desde Mercado Pago): la reserva se
  anula, llega una alerta al admin y un aviso al recomendador.
- Si no se puede generar el link o el QR, la reserva queda **Fallida** y no ocupa lugar.
- **Caducidad automática:** efectivo pendiente a las 12 h (las reservas que ya estaban pendientes el 19/12/2026 conservan sus 24 h); a 3 h de caducar el recomendador recibe un aviso "Reserva por caducar" (portal y push); links de tarjeta abandonados a las 3 h y
  PIX a la hora (o cuando venza el último QR), siempre consultando antes al proveedor (nunca se caduca
  un pago real). Al caducar o
  cerrarse una orden se cancelan sus ampliaciones pendientes.
- **Borrar definitivamente** (detalle de la orden, solo super_admin y admin): borra la orden de la base, sin vuelta atrás; desaparece
  también del portal del recomendador y de sus liquidaciones. Pide un motivo y escribir BORRAR. Si la orden tiene dinero online sin
  devolver, antes hay que reintegrarla (o confirmar que ya se devolvió por fuera); si la venta ya estaba rendida o liquidada, pide una
  confirmación extra. Sirve para limpiar órdenes de prueba y para poder borrar a un recomendador que solo tenía ventas de prueba
  (un recomendador con ventas no se puede borrar). También se puede hacer **en lote**: al seleccionar varias órdenes en la lista aparece
  "Borrar…" (junto a Archivar), solo en la pestaña Órdenes de la ficha de un recomendador (donde se ven también sus órdenes archivadas, marcadas) y nunca en la lista general ni en el Archivo, para no borrar por error órdenes de otros; mismo motivo y confirmaciones; es todo o nada (si una está bloqueada, no se borra ninguna). Lo normal es **archivar**.
- **Archivo:** las órdenes cerradas se archivan solas a los N días (Settings → "Archivo automático",
  por defecto 5). Se pueden restaurar. Se busca por nombre, email o número de reserva. Archivar una venta que falta rendir o liquidar no la salda: sigue en la lista de pendientes del recomendador.
- **Filtros por fecha** (Órdenes y Archivo): usan el día de Buenos Aires, también para lo vendido después de las 21 h.

**Dónde mirar:** `api/src/routes/admin/orders.ts`, `api/src/services/paymentTransitionLogic.ts`,
`api/src/services/expireOrders.ts`, `apps/web/src/pages/admin/OrderDetail.tsx`.

---

## 5. Modificar una reserva (sumar o quitar pasajeros, traslado, fecha)

- **Ventanas:** modificar y cancelar requieren cierta anticipación al servicio (Settings → "Ventanas
  horarias": "Anticipación mínima para modificar / para cancelar"). Pasada la ventana, no deja:
  ni reducir ni ampliar, al admin tampoco.
- **Shows que ya pasaron:** terminado el día del show, el recomendador ya no puede modificar,
  cancelar, reprogramar ni cambiar el hotel (sí confirmar un cobro). Cualquier corrección la hace el
  admin.
- **Histórico de la orden — qué se cobró y qué se devolvió:** cada ampliación (a cobrar, cobrada en efectivo o por tarjeta) y cada reducción muestra un cuadro con el desglose por **adultos, menores, infantes y traslado** (cantidad × precio congelado de la reserva), el total en USD y en ARS, y la fecha y hora del movimiento; el título del evento dice si fue efectivo o tarjeta. El traslado es lo que sobra del monto una vez restadas las entradas (incluye el de los infantes, que no pagan entrada pero sí traslado). El primer paso de la orden muestra **qué incluía la compra original** (adultos, menores, infantes y traslado con su precio). Cada ampliación o reducción nueva guarda cómo estaba la reserva **antes y después**, así el cuadro dice cuántos pasajeros tenían traslado y a qué precio, y cierra con "Quedó en: …". Se arma al leer el histórico (`services/eventBreakdown.ts`): las ampliaciones y reducciones anteriores a este cambio muestran su desglose, pero sin la cantidad exacta de pasajeros con traslado; y en una reserva que ya se había modificado antes no se puede reconstruir con certeza la compra original, así que ahí no se muestra. Lo ven el recomendador y el admin.
- **También quedan en el histórico** el link de pago de una ampliación con tarjeta (cuando se genera, antes de pagarse) y el pago real que llega sobre una orden que ya se había marcado pagada a mano.
- **Reserva en efectivo sin cobrar:** al reducirla no hay devolución; solo baja el monto a cobrar, y
  el email al cliente lo dice así. También se puede **ampliar sin cobrar**: la ampliación queda aparte, se
  cobra después de la reserva original (son dos cobros) y el admin los ve separados en el detalle. En el portal del recomendador, si la reserva y su ampliación están sin cobrar, hay **un solo botón** ("Confirmar cobro de todo (reserva + ampliación)") que muestra la suma y cobra las dos juntas; la ampliación conserva solo "Cancelar". Si la reserva ya estaba cobrada, queda únicamente el botón de la ampliación.
- **Cambios sin plata:** se puede quitar un infante o dar de baja un traslado incluido; se guarda sin
  reintegro.
- **Cambiar el hotel** de un traslado no cambia el importe. Si el hotel nuevo es de otra zona (otra
  tarifa), el recomendador no puede hacerlo y se lo pide al admin; al admin se le muestra la
  diferencia y confirma con "Cambiar igual". Para cobrarla o devolverla, quita el traslado y lo
  vuelve a sumar con el hotel nuevo.
- **Quitar pasajeros o traslado:**
  - tarjeta: el admin reduce y el sistema **reintegra la diferencia** por Mercado Pago;
  - efectivo: lo hace el admin o el recomendador, y el recomendador le devuelve la diferencia en mano;
  - PIX: no hay reintegro automático (se gestiona a mano desde Nautt).
- **Sumar pasajeros (ampliación):**
  - tarjeta: el admin genera un **link de pago por la diferencia** (vence a las 3 h);
  - efectivo: queda una **ampliación pendiente de cobro** (vence a las 12 h) que el recomendador cobra
    y confirma.
  - El pasajero nuevo paga lo mismo que los originales (precios congelados). Si el grupo ya tenía
    traslado, se suma para los nuevos al mismo precio. Si no tenía, se puede activar para todos.
  - Infantes solos o un traslado incluido se aplican directo, sin cobro.
- **Simetría:** sumar y después quitar los mismos pasajeros deja la orden exactamente igual. El total
  se mueve exactamente por lo cobrado o lo devuelto.
- **Fecha y pasajeros juntos:** se guardan en una sola operación; si algo no se puede (cupo, día,
  ampliación pendiente), no cambia nada y no se devuelve ni se cobra plata. Sale un solo aviso.
- **Anular una ampliación pendiente** (la cancela el admin o el recomendador, o vence) avisa por email
  al cliente (si se le había avisado que debía pagar) y al admin; si no la canceló el recomendador, le
  llega un aviso en su portal. Queda en el historial.
- Destildar "notificar al cliente" al sumar pasajeros en efectivo hace que al cliente no le llegue el
  aviso de ampliación pendiente. La confirmación del cobro se manda siempre.
- Los **infantes** figuran en el comprobante, el historial, las listas, los emails y las descargas.
- **Con una ampliación pendiente no se puede volver a modificar** la reserva: hay que cobrarla o
  cancelarla primero.
- Esa traba es **solo para modificar**: una ampliación pendiente **no impide cancelar ni reintegrar**.
  Al cerrarse la orden (cancelación o reintegro total), la ampliación pendiente se cancela sola.
- **Reprogramar** (cambiar la fecha): verifica cupo en la fecha nueva, que la casa opere ese día y el
  horizonte. El recomendador solo puede reprogramar sus ventas en efectivo; las online las reprograma
  el admin.
- El reintegro de una reducción por tarjeta sale del pago original: si la reserva tuvo ampliaciones
  pagadas aparte y la devolución supera lo que queda del pago original, el sistema frena y pide hacerlo
  con un reintegro total o a mano.

**Dónde mirar:** `api/src/services/orderIncrease.ts`, `orderReduction.ts`, `orderAddon.ts`,
`api/src/repos/addons.ts`, `apps/web/src/components/admin/ModifyReservationModal.tsx`.

---

## 6. Reintegros

- Desde el detalle de la orden → **Reintegrar reserva** (solo tarjeta con pago confirmado). El detalle
  dice qué pasarela cobró (Mercado Pago o Payway) y el dinero se devuelve por esa.
- **Total:** devuelve el pago original **y cada ampliación pagada por link**; la orden pasa a
  Reintegrada y se cancelan las ampliaciones pendientes. Si las reducciones ya habían devuelto todo el pago original, devuelve lo que
  queda en las ampliaciones; esas reducciones nunca anulan por sí solas la reserva.
- **Parcial:** un monto en USD; sale solo del pago original (tope: total menos ampliaciones). La orden
  sigue Pagada con el total y la comisión ajustados.
- Repetir el botón (doble clic, error de red) **nunca devuelve dos veces**: Mercado Pago reconoce el
  mismo reintegro. Si falla a la mitad, se puede reintentar sin riesgo.
- La plata vuelve a la tarjeta del cliente en los plazos de la pasarela (días hábiles).

**Dónde mirar:** `api/src/routes/admin/orders.ts` (refund), `api/src/services/refundLogic.ts`.

---

## 7. Recomendadores

- **QR permanente:** el QR de cada recomendador lleva su código, que no cambia nunca: un flyer impreso no hay que reimprimirlo
  aunque se cambie el alias, el diseño o la landing. El código no se puede editar, y un recomendador con ventas no se puede borrar
  (se desactiva: sus ventas, liquidaciones y QR se conservan). La excepción es el dominio: si `tangoqr.net` cambiara, los QR dejarían
  de funcionar, por eso hay que mantenerlo con renovación automática.
- **Alta y edición** (pantalla Recomendadores): **alias** (se genera solo; "Sugerir otro" propone uno al azar; cambiarlo pide confirmación y el
  anterior sigue funcionando), código del QR (histórico: sigue valiendo), perfil (recepción, choferes, guías,
  agencias, freelance, comercios), contacto, y permisos:
  - **Permanente:** puede vender en **efectivo**;
  - **Tarjeta habilitada:** puede generar ventas con link de tarjeta o PIX desde su portal;
  - **Mi equipo:** puede tener personas que firman con PIN; con o sin PIN obligatorio ("modo abierto");
  - personalización de su landing y botón de WhatsApp.
- **Qué ve el pasajero al escanear el QR:** en la pestaña Datos hay una sección con **Presentación al pasajero** (Neutro, Hotel o Conserje) y **Nombre que ve el pasajero** (hasta 40 caracteres; obligatorio solo en Hotel), con una **vista previa** del cartel en español. Neutro no afirma quién recomienda ni muestra "Recomendado por…"; Hotel nombra al hotel una sola vez; Conserje dice que lo recomienda el conserje sin nombrar al hotel. El Perfil ya no cambia ese texto (solo comisión), y el Nombre / Razón social es interno: nunca se muestra al pasajero. Los recomendadores anteriores quedaron en Neutro, salvo Hotel Carsson (REC-3I7L) que está en Hotel. Textos en español, inglés y portugués.
- **Comisión:** (online: el % se aplica solo al servicio, adultos y menores, **sin el traslado**; las ventas anteriores al 14/12 conservan el cálculo viejo sobre el total) base por perfil (Settings → "Comisión base por perfil", por defecto 10 %) + ajuste del
  servicio, salvo un ajuste especial para esa combinación, que reemplaza al del servicio. Se congela al
  crear la venta.
- **Modificar y cancelar una reserva en efectivo** (portal del recomendador, al abrir una orden): son dos botones grandes tipo tarjeta, uno al lado del otro ("Modificar" en dorado y "Cancelar" en rojo), con un aviso debajo si la ventana de anticipación o el show ya pasado los bloquea.
- **Portal del recomendador, barra lateral y campanita:** abajo de la barra lateral figura quién está logueado: el nombre completo del recomendador (se parte en renglones, no se corta) y debajo su alias; tocarlo lleva al Resumen, que hace de perfil. Con la barra contraída queda un círculo con su inicial. La campanita de notificaciones (computadora) es un botón circular flotante, sobrio, con el contador de avisos sin leer.
- **Nombre de la cuenta del recomendador** (saludo del Resumen y barra lateral): si el nombre viene como "Hotel Carsson - Conserjería", se muestra el lugar grande ("Hola, Hotel Carsson") y el sector después del guion más chico y debajo ("Conserjería"). Antes el saludo cortaba todo menos la primera palabra ("Hola, Hotel").
- **Tarjetas de servicio del recomendador** (Catálogo, Nueva reserva y la reserva que carga el admin): cada servicio muestra al lado del título el **logo de su casa** (si no tiene logo, una foto de la casa) y el nombre de la casa arriba del título, para asociar cada servicio con su casa.
- **Portal del recomendador:** Catálogo (con su comisión por servicio), Nueva reserva, Órdenes (sus
  ventas: confirmar cobro, cancelar, modificar efectivo, ver su ganancia), Mi cuenta, Mi equipo,
  Notificaciones, Archivo, Configuración (ve el dólar, las ventanas y el horario límite), **Guía** y Ayuda.
- **Resumen del recomendador (25/12/2026) = "¿cómo me está yendo?":** sin deudas ni liquidaciones. Muestra **Tu ganancia de [mes]** (incentivos por recomendación de las ventas online + ganancia estimada en reservas asistidas), comparada con el mes anterior ("23% más que noviembre", o "Te faltan ARS X para igualar noviembre"; sin ganancia el mes anterior no se compara), las reservas confirmadas y los pasajeros (adultos, menores e infantes). **Reserva asistida** = en efectivo; su ganancia es **estimada**: precio sugerido − neto a rendir (el recomendador puede cobrar otro valor). Cuenta lo pagado online y lo cobrado en efectivo, en el mes del pago (hora de Buenos Aires); canceladas, caducadas y reintegradas quedan afuera. Es de toda la cuenta, con su equipo. Si debe neto, el cartel verde lleva a Mi cuenta.
- **Escaneos de tu QR (Resumen, desde el 25/12/2026):** cuántas veces escanearon el QR del recomendador **Hoy**, en **7**, **15** o **30 días** (abre en 7), o en **un día puntual o un rango elegido en un calendario** ("Elegir días"; hasta un año atrás y nunca antes de que se empezara a contar; en el celular se abre centrado), con barras por día (por semana si el período pasa de 62 días) y la comparación con el período anterior, en tono neutro si bajó. Cuenta **solo el QR**, incluidos los ya impresos: los links compartidos y el alias no suman. El mismo celular cuenta una vez cada 30 minutos. Es de toda la cuenta (el equipo comparte el QR) y **aproximado**: si alguien escanea y cierra antes de que cargue la página, no se cuenta. Los escaneos anteriores a que se publicara no existen; mientras el período los abarque, la tarjeta dice "Contamos desde el…". Solo se guarda un total por día, sin datos del turista (`seller_qr_scans`, migr. 089).
- **Mi cuenta (antes "Liquidaciones") = "¿cómo están mis números?":** **A cobrar** (incentivos online pendientes de pago), **Cobrado** (lo pagado este mes y el total) y **A rendir** (neto de las reservas en efectivo), más un **historial** que junta los incentivos pagados y las rendiciones recibidas; al tocar una fila se ven sus reservas, cada una con fecha del show, pasajeros, cuándo se reservó y se pagó, precio, traslado, nacionalidad, teléfono y quién la cargó, y un botón **"Ver la orden"** que la abre en Órdenes o, si ya pasó al Archivo, en el Archivo (sola, con "Ver todo el Archivo" para volver a la lista). Una cuenta sin efectivo no ve lo de reservas asistidas ni "A rendir", salvo que todavía deba un neto. La dirección vieja (`/seller/liquidaciones`) lleva a la nueva.
- **Vocabulario del portal:** "incentivo", nunca "comisión" ni "facturación".
- **Guía (videos):** sección del portal con videos cortos (voz, subtítulos y tarjetas de información) que explican cómo usarlo: un pantallazo de qué es Tango QR, cuánto ganás con cada venta, tu Archivo y qué ves en Configuración, compartir el QR y el alias, cargar una reserva en efectivo, modificar una reserva en efectivo, cancelar una reserva en efectivo, cargar una reserva con tarjeta o PIX, sumar al equipo y usar el PIN, seguir órdenes y liquidaciones. **Cada cuenta ve solo los videos de las funciones que tiene**: los de efectivo (cargar, modificar y cancelar) solo las cuentas permanentes (`is_permanent`), el de tarjeta/PIX solo las que tienen tarjeta habilitada (`card_enabled`), el de Mi equipo solo las que tienen el equipo habilitado (`team_enabled`); los generales, todas. Se prende o apaga solo al cambiar esas funciones. Los archivos están en `apps/web/public/guia/` y el catálogo en `lib/guideVideos.ts` (con test). Los videos se producen con `videos/` (guía de estilo en `videos/ESTILO.md`). Si cambia una pantalla que un video muestra, hay que volver a grabarlo.
- **Ficha del recomendador**, por pestañas: Datos, Código QR, **Órdenes** (todas sus órdenes con los mismos filtros y acciones
  que la pantalla Órdenes: estado, fechas y, si tiene equipo, la persona que la cargó), Ventas e incentivos (liquidar y rendir)
  y Equipo. La pantalla Órdenes general sigue filtrando por recomendador igual que siempre.
- **Conexión:** la lista y la ficha del recomendador muestran un punto verde **"En línea"** si tiene el portal abierto ahora
  (aunque sea en una pestaña de fondo; no mide si está vendiendo), o su **última conexión** ("Hace 5 min", "Ayer 20:10",
  fecha). Se registra desde el 12/12/2026: antes de esa fecha nadie tiene dato ("Sin conexiones"). Es la conexión de la
  cuenta: las personas del equipo que firman con PIN entran por la misma. Con la API de prod dormida nadie figura en línea.
- **Reclamo de atribución:** una persona del equipo puede reclamar una venta online que entró sin
  recomendador; queda pendiente hasta que la aprueba el administrador del recomendador con su PIN.
- **Avisos:** cada vez que el admin cambia una venta del recomendador (reintegro, modificación, fecha,
  estado, cobro) le llega un aviso en su portal, aunque el admin no notifique al cliente.

**Dónde mirar:** `api/src/routes/admin/sellers.ts`, `api/src/routes/seller/index.ts`,
`api/src/services/commission.ts`, `commissionRule.ts`, `api/src/repos/sellerMembers.ts`,
`apps/web/src/pages/seller/SellerGuide.tsx` y `lib/guideVideos.ts` (Guía).

---

## 8. Liquidaciones

- **Online (tarjeta y PIX):** cobramos nosotros y le **liquidamos** la comisión al recomendador. En el
  admin se marcan las ventas como liquidadas; le llega email y aviso con el total de ESA liquidación.
- **Efectivo:** el recomendador cobra todo, se queda su comisión y nos **rinde el neto**. En el admin
  se marca el neto como rendido. Una venta en efectivo **rendida ya no se puede modificar ni cancelar**
  (el admin sí puede cambiarle el estado, confirmando y con motivo).
- **No se puede marcar rendida** una venta con una ampliación sin cobrar: primero se cobra o se cancela.
- **Lo liquidado no cambia para atrás:** si una venta ya liquidada se reduce, se amplía o se
  reintegra, su comisión no se recalcula; queda registrada la diferencia en el historial de la orden
  para ajustarla a mano en la próxima liquidación.
- El historial de Mi cuenta del recomendador muestra lo liquidado aunque después se haya
  reintegrado la venta.
- **Neto en efectivo:** neto en USD × dólar de la orden; si el servicio no tenía neto, total − comisión.
  Es el mismo número en los emails, el portal y el panel.
- Al **modificar** una venta en efectivo, el neto suma o resta el neto de cada persona que entra o sale
  (el que valía al reservar, aunque la casa lo haya cambiado). En ventas anteriores a diciembre de 2026
  se ajusta en proporción al precio.
- El **porcentaje** que ve el recomendador en su catálogo es el de las ventas online (tarjeta y PIX);
  en efectivo, con neto cargado, su ganancia es lo que cobra menos el neto.
  La comisión en ARS se calcula sin markup y el neto con markup: la diferencia le queda al recomendador
  (política vigente).

**Dónde mirar:** `api/src/repos/sellers.ts` (markCommissionsPaid, markNetSettled),
`api/src/repos/sellerAccount.ts` y `services/sellerAccountLogic.ts` (Resumen y Mi cuenta),
`api/src/repos/sellerQrScans.ts` y `apps/web/src/lib/qrScan.ts` (escaneos del QR),
`apps/web/src/pages/admin/sections/SellerOrdersSection.tsx`, `apps/web/src/pages/seller/SellerAccount.tsx`, `SellerDashboard.tsx`.

---

## 9. Efectivo (ventas del recomendador)

- Solo recomendadores **permanentes**. La reserva queda **Pendiente** hasta que el recomendador (o el
  admin en su nombre) **confirma el cobro**, indicando si cobró en ARS o USD. Si no lo confirma en
  12 h, caduca y libera el cupo.
- **Qué recibe el cliente al tomar la reserva:** un email "Reserva registrada — falta el pago" (se manda aunque todavía no haya pagado) con los tres pasos —entregarle el pago al recomendador, que el recomendador la marque como pagada, y ahí le llega el ticket— y el plazo de 12 horas. La pantalla "¡Reserva tomada!" le dice a qué casilla se mandó ese email y repite los pasos (en español, inglés y portugués). El ticket (voucher) sale recién cuando se confirma el cobro. Al recomendador que carga la reserva desde su portal también se le avisa que el pasajero ya recibió el email y que debe marcarla como cobrada.
- El recomendador también puede confirmar o cancelar desde el **link del email** que recibe.
- Puede cancelar sus ventas en efectivo (dentro de la ventana de cancelación y si no las rindió).

**Dónde mirar:** `api/src/routes/seller/index.ts`, `api/src/routes/action.ts`, `api/src/services/expireOrders.ts`.

---

## 10. Emails

Salen desde `@tangoqr.net`. El **email del admin** y la **dirección de respuesta** se configuran en
Settings → "Emails". Si un envío falla por un error transitorio, se reintenta.

| Cuándo | A quién |
|---|---|
| Reserva en efectivo caducada (12 h sin cobro) | cliente, recomendador, admin |
| Pago confirmado | cliente (con voucher), recomendador, admin |
| Reserva en efectivo creada / cobrada | cliente, recomendador, admin |
| Link de pago (tarjeta/PIX desde portal o admin) | cliente |
| Modificación, ampliación, reprogramación, cancelación, reintegro | cliente (si el admin lo deja tildado), recomendador, admin |
| Liquidación de comisión / rendición de neto | recomendador (copia al admin) |
| Alerta [URGENTE] de pago a reconciliar | admin |
| Invitaciones y recuperación de contraseña o PIN | el usuario correspondiente |

Los mails nombran al recomendador por su **alias** (`foco.toro`) y le hablan de "tu alias"; el código viejo ya no se muestra.

**Registro:** el histórico de cada orden (admin) muestra cada mail enviado o que **no** se pudo enviar (en rojo, con el
motivo): así se sabe si el cliente recibió su comprobante. Además, Resend avisa si el mail **se entregó** (verde), **rebotó**
o fue **marcado como spam** (rojo): un rebote o una queja le llega al admin con un mail `[URGENTE] Mail que no llegó`, que
indica qué hacer (revisar el email cargado y avisarle por WhatsApp). Pasa también con invitaciones y recuperación de contraseña.

**Quién aparece en cada mail (desde el 20/12/2026):** todo mail de una reserva que le llega al **recomendador** trae el **nombre del cliente** (y su teléfono cuando se lo tiene), y todo mail al **admin** trae el **cliente** y el **recomendador** (nombre y alias); también las alertas "pago a reconciliar" y "mail que no llegó" cuando la referencia es de una reserva. El mail de reintegro del admin ya no es el del cliente. El escenario `mails-efectivo` lo comprueba para todos los tipos de mail.

**Cómo se nombra al recomendador en los mails al cliente:** con el **nombre que ve el pasajero** si está en modo Hotel, "tu conserje" en modo Conserje y "tu recomendador" en Neutro. El nombre interno (Nombre / Razón social) no sale nunca. En un **reintegro parcial**, el recomendador lee que la reserva sigue vigente y cuánto incentivo le queda.

En efectivo los mails al cliente **no muestran importes** (el recomendador cobra lo que define). Solo una
reserva **pagada** lleva "este email es tu entrada" y el voucher. Destildar "notificar al cliente" no deja sin
mail al admin ni al recomendador.

**Alertas [URGENTE]** (una sola vez por pago): pago aprobado sin reserva, doble cobro, pago sobre una
orden ya cerrada, pago sobre una "Fallida" sin lugar, ampliación pagada dos veces, pago llegado después de vencer su cupo en espera, ampliación cobrada que no se pudo
sumar, PIX pagado de un QR viejo.

**Dónde mirar:** `api/src/services/email.ts`, `emailRetry.ts`, `emailContactsLogic.ts`, `emailDeliveryLogic.ts` y
`api/src/routes/emailWebhook.ts` (aviso de entrega de Resend).

---

## 10b. Avisos push en el celular (PWA)

- **Qué son:** avisos que llegan al celular con la app cerrada, como un mensaje, para el recomendador y para el admin. Cada persona los activa **en su propio dispositivo** con el botón **"Activar avisos"** (recomendador: pantalla Notificaciones; admin: Settings). Se pueden desactivar con el mismo botón.
- **iPhone:** solo funcionan con la app **instalada en la pantalla de inicio** (Compartir → Agregar a inicio) y abierta desde ese ícono (iOS 16.4 o más). La pantalla lo explica. En Android y en computadora funcionan desde el navegador.
- **El permiso lo da cada persona:** si lo bloquea en el navegador, la tarjeta dice cómo habilitarlo.
- **Recomendador recibe un aviso por cada novedad de sus órdenes** (las mismas que ya ve en su campanita): venta confirmada, reserva nueva para cobrar, **reserva por caducar** (a 3 h de vencer sin marcar el cobro), reserva o ampliación que le cargó el equipo, modificación o cancelación hecha por el equipo, reserva caducada, ampliación anulada, rendición y liquidación. Al tocar el aviso se abre la venta.
- **Admin recibe:** venta pagada, reserva en efectivo nueva, reserva cancelada por un recomendador, alerta [URGENTE] de pago y **mail que no llegó** (rebote, queja de spam o falla de envío: hay que revisar la reserva y avisarle al cliente por WhatsApp). Al tocarlo se abre la orden.
- **Preferencias por persona** (en la misma tarjeta, una vez activados los avisos): cada cuenta elige **qué tipos de aviso recibe** y un horario de **"No molestar"** (hora de Buenos Aires; puede cruzar la medianoche, por ejemplo 22:00 a 08:00). Vale para todos los celulares de la cuenta y se guarda solo al tocar. Lo que se silencia no se manda después: el aviso igual queda en la campanita del portal. Sin preferencias guardadas, todo llega.
  - **Recomendador elige entre:** Ventas y reservas nuevas · Cobros y vencimientos · Cambios en tus reservas · Liquidaciones y rendiciones · Otros avisos.
  - **Admin elige entre:** Ventas y reservas · Cancelaciones · Alertas. La **alerta [URGENTE] de pago suena aunque esté en "No molestar"** (si apaga "Alertas", no llega).
  - El botón "Enviar aviso de prueba" llega siempre.
- **Texto corto y sin datos del cliente:** solo un título y el número de reserva (#1042), nunca nombres ni montos, porque el aviso pasa por los servidores de Apple y Google. El detalle se ve al abrir la app.
- **Si no están las claves** (`VAPID_PUBLIC_KEY` y `VAPID_PRIVATE_KEY`), la tarjeta no aparece y el resto de la app anda igual.

**Dónde mirar:** `api/src/services/push.ts`, `pushLogic.ts` (textos), `api/src/routes/push.ts`, `repos/notifications.ts` (donde nacen los avisos), `apps/web/src/lib/push.ts`, `components/PushToggle.tsx`, `public/sw.js`.

---

## 11. Configuración (Settings) y contenido

- **Medios de pago** (solo super_admin y admin): prender o apagar Mercado Pago, Payway y PIX para
  todo el sitio. El cliente ve un solo botón "Tarjeta": cobra Mercado Pago y, si falla, puede probar
  con Payway; con Mercado Pago apagado cobra Payway. "Modo prueba" significa que Payway no mueve plata
  real. Payway puede tardar unos minutos en confirmar un pago si el cliente cierra la página.
- **Tipo de cambio USD → ARS:** automático (dólar oficial cada 30 min + markup %) o manual.
- **Comisión base por perfil**, **Ventanas horarias** (modificar/cancelar), **Archivo automático**,
  **Emails**, **WhatsApp de contacto**, **Modo mantenimiento** (la web pública muestra un aviso y no
  vende).
- **Contenido:** textos de la landing (Nosotros, Términos) y preguntas frecuentes, en **español, inglés y portugués**. **Nada se traduce solo**: cada idioma se escribe a mano en Contenido, y al cambiar el español hay que actualizar también el inglés y el portugués (el panel lo recuerda). Si un idioma queda vacío, la página se muestra en español. El 20/12/2026 se cargó el portugués de Nosotros y de las 14 preguntas y se corrigió el inglés de Nosotros (migración 087); también el portugués de los Términos.
- **Casas y servicios** (Productos): fotos, descripción, menú, días de operación de la casa y de cada
  servicio, precios de adulto/menor/infante, traslado y su precio (y el de Palermo), netos, capacidad y
  ajuste de comisión del servicio. ⚠️ Muchos precios de menor son provisorios (50 % del adulto).

**Dónde mirar:** `apps/web/src/pages/admin/SettingsPage.tsx`, `ProductForm.tsx`, `ContentPage.tsx`,
`api/src/services/settings.ts`, `exchangeRateLogic.ts`.

---

## 12. Lo técnico, en una línea cada cosa

- Prod y develop corren en Render; la base es Supabase. La API de prod está en plan gratuito: **se
  duerme** si nadie la usa y tarda ~1 min en despertar (y mientras duerme no caduca nada).
- Cada cambio pasa por tests y un **índice de solidez** (0–100) que el equipo mide en cada subida.
- El asistente IA arranca con un menú por temas (Tickets, Estadísticas, Órdenes,
  Disponibilidad, Recomendadores, Productos, Guías); el botón ☰ lo vuelve a abrir. Las opciones con "completar" dejan la frase
  empezada para agregar el dato.
- Cuando el asistente nombra una pantalla, una orden, un recomendador o una casa, deja un **enlace**:
  con un clic se abre ahí (en la pestaña, sección o filtro que corresponde) y el chat se cierra.
- El asistente IA es de **solo lectura**: no puede modificar nada. Si el admin reporta una falla o pide
  un cambio, arma un **ticket**: el admin lo lee y, si quiere, lo carga en el Trello del equipo de
  desarrollo con el botón "Subir a Trello" (con confirmación) o lo copia a mano. Al subirlo se muestra
  su identificador (por ejemplo, BUG-12), que sirve para hablar del reporte con el equipo. El asistente
  también puede mirar el tablero: en qué lista está un ticket, sus comentarios y qué hay pendiente.
