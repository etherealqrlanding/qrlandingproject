-- ─────────────────────────────────────────────────────────
-- Preguntas frecuentes del portal del recomendador, al día con el portal del 25/12/2026: dicen "incentivo" (no "comisión"),
-- "Órdenes" (no "Mis Ventas"), "Mi cuenta" (no "Liquidaciones") y "tarjeta o PIX" (no "Mercado Pago"), y explican que el
-- incentivo online es un porcentaje del servicio que varía según el show. La marca pasa a ser Tango QR.
--
-- Solo cambia una pregunta si su respuesta sigue EXACTAMENTE como la dejaron las migraciones 023 y 082: lo que alguien haya
-- editado desde el panel (Contenido) no se toca, ni tampoco el orden ni las preguntas agregadas. Se puede correr dos veces.
-- Avisa en el log cuántas cambió. No toca ventas, comisiones, netos ni tipos de cambio.
-- ─────────────────────────────────────────────────────────

DO $m$
DECLARE cambiadas INT;
BEGIN
  CREATE TEMP TABLE faq_nueva (q_vieja TEXT, a_vieja TEXT, q_nueva TEXT, a_nueva TEXT) ON COMMIT DROP;
  INSERT INTO faq_nueva VALUES
    ($q$¿Cómo funciona mi código QR?$q$,
     $q$Tu QR y tu link de referido están vinculados a tu código único. Cuando un pasajero lo escanea o accede al link, queda automáticamente asociado a vos. Cada venta que se concrete a partir de ese acceso te genera una comisión. Podés mostrar el QR en pantalla, imprimirlo o compartir el link por WhatsApp.$q$,
     $q$¿Cómo funciona mi código QR?$q$,
     $q$Tu QR y tu link de referido están vinculados a tu código único. Cuando un pasajero lo escanea o accede al link, queda automáticamente asociado a vos. Cada venta que se concrete a partir de ese acceso te genera un incentivo. Podés mostrar el QR en pantalla, imprimirlo o compartir el link por WhatsApp.$q$),
    ($q$¿Cuánto gano por cada venta?$q$,
     $q$Tu comisión es un porcentaje fijo del valor del servicio de cada venta (adultos y menores), sin contar el traslado. En efectivo, tu ganancia es lo que cobrás menos el neto que nos rendís. Podés ver tu porcentaje exacto en la sección Resumen del portal. El monto se acumula en tu cuenta y se te liquida periódicamente por el equipo de Tangos y Milongas Tickets.$q$,
     $q$¿Cuánto gano por cada venta?$q$,
     $q$Tu incentivo online es un porcentaje del valor del servicio, sin contar el traslado, y varía según el show y la opción. El porcentaje de cada opción lo ves en Catálogo. En efectivo, tu ganancia es lo que cobrás menos el neto que nos rendís. El monto se acumula en tu cuenta y se te liquida periódicamente por el equipo de Tango QR.$q$),
    ($q$¿Cómo creo una reserva para un pasajero?$q$,
     $q$Entrá a "Nueva Reserva", elegí la experiencia y el tier, completá los datos del pasajero y el método de pago. Si elegís efectivo, el pasajero te paga a vos y luego confirmás el cobro desde "Mis Ventas". Si elegís Mercado Pago, se genera un link de pago que el pasajero usa para abonar online.$q$,
     $q$¿Cómo creo una reserva para un pasajero?$q$,
     $q$Entrá a "Nueva Reserva", elegí la experiencia y el tier, completá los datos del pasajero y el método de pago. Si elegís efectivo, el pasajero te paga a vos y luego confirmás el cobro desde "Órdenes". Si elegís tarjeta o PIX, se genera un link de pago que el pasajero usa para abonar online.$q$),
    ($q$¿Qué diferencia hay entre cobrar en efectivo y por Mercado Pago?$q$,
     $q$En efectivo: vos cobrás el total al pasajero, te quedás con tu comisión y rendís el neto al operador. En Mercado Pago: el pasajero paga online directamente, y el operador te transfiere tu comisión al liquidar el período.$q$,
     $q$¿Qué diferencia hay entre cobrar en efectivo y con tarjeta o PIX?$q$,
     $q$En efectivo: vos cobrás el total al pasajero, te quedás con tu incentivo y rendís el neto al operador. Con tarjeta o PIX: el pasajero paga online directamente, y el operador te transfiere tu incentivo al liquidar el período.$q$),
    ($q$¿Cómo confirmo que cobré en efectivo?$q$,
     $q$En "Mis Ventas", expandí la reserva que dice "Pendiente" y tocá el botón "Confirmar cobro en efectivo". Recién ahí se confirma la reserva, el pasajero recibe su email de confirmación y la comisión queda registrada a tu favor.$q$,
     $q$¿Cómo confirmo que cobré en efectivo?$q$,
     $q$En "Órdenes", expandí la reserva que dice "Pendiente" y tocá el botón "Confirmar cobro en efectivo". Recién ahí se confirma la reserva, el pasajero recibe su email de confirmación y el incentivo queda registrado a tu favor.$q$),
    ($q$¿Puedo modificar o cancelar una reserva?$q$,
     $q$Sí. Desde "Mis Ventas" podés agregar o quitar pasajeros, cambiar la fecha de servicio, o cancelar, siempre que estés dentro del plazo permitido antes del evento. Expandí la reserva y usá las opciones disponibles.$q$,
     $q$¿Puedo modificar o cancelar una reserva?$q$,
     $q$Sí. Desde "Órdenes" podés agregar o quitar pasajeros, cambiar la fecha de servicio, o cancelar, siempre que estés dentro del plazo permitido antes del evento. Expandí la reserva y usá las opciones disponibles.$q$),
    ($q$¿Cuándo y cómo me pagan las comisiones?$q$,
     $q$Las comisiones de ventas por Mercado Pago se liquidan periódicamente por el equipo. Podés ver el historial en la sección "Liquidaciones". Cuando se procesa un pago, recibís un email con el detalle del monto y las ventas incluidas.$q$,
     $q$¿Cuándo y cómo me pagan los incentivos?$q$,
     $q$Los incentivos de ventas con tarjeta o PIX se liquidan periódicamente por el equipo. Podés ver lo que tenés a cobrar y el historial en la sección "Mi cuenta". Cuando se procesa un pago, recibís un email con el detalle del monto y las ventas incluidas.$q$),
    ($q$¿Qué pasa si un pasajero quiere cancelar o no se presenta?$q$,
     $q$Podés cancelar la reserva desde "Mis Ventas". Si el pago fue en efectivo, coordinás la devolución directamente con el pasajero (el portal te ofrece ingresar el motivo y notifica al pasajero automáticamente). Si fue por Mercado Pago, el equipo gestiona el reintegro.$q$,
     $q$¿Qué pasa si un pasajero quiere cancelar o no se presenta?$q$,
     $q$Podés cancelar la reserva desde "Órdenes". Si el pago fue en efectivo, coordinás la devolución directamente con el pasajero (el portal te ofrece ingresar el motivo y notifica al pasajero automáticamente). Si fue con tarjeta o PIX, el equipo gestiona el reintegro.$q$),
    ($q$¿Cómo funciona el neto a rendir en ventas en efectivo?$q$,
     $q$Cuando cobrás en efectivo recibís el total de la venta. Tu comisión ya está dentro de ese monto, así que el "neto a rendir" es lo que le corresponde al operador (total menos tu comisión). En el Resumen podés ver si tenés neto pendiente de rendir.$q$,
     $q$¿Cómo funciona el neto a rendir en ventas en efectivo?$q$,
     $q$Cuando cobrás en efectivo, el "neto a rendir" es lo que le corresponde al operador, y tu ganancia es lo que cobrás menos ese neto. En "Mi cuenta" podés ver cuánto tenés a rendir y las rendiciones que ya recibimos.$q$),
    ($q$¿Puedo usar el link en lugar del QR?$q$,
     $q$Sí, tu link de referido funciona exactamente igual que el QR. Podés compartirlo por WhatsApp, email o redes sociales. Cualquier reserva que se genere a partir de ese link te acredita la comisión de la misma manera.$q$,
     $q$¿Puedo usar el link en lugar del QR?$q$,
     $q$Sí, tu link de referido funciona exactamente igual que el QR. Podés compartirlo por WhatsApp, email o redes sociales. Cualquier reserva que se genere a partir de ese link te acredita el incentivo de la misma manera.$q$);

  SELECT COUNT(*) INTO cambiadas
    FROM settings s, jsonb_array_elements(s.value->'items') i JOIN faq_nueva n ON i->>'q_es' = n.q_vieja AND i->>'a_es' = n.a_vieja
   WHERE s.key = 'faq_seller_page';

  IF cambiadas > 0 THEN
    UPDATE settings s
       SET value = s.value || jsonb_build_object(
             'updated_at', to_jsonb(NOW()),
             'items', (SELECT jsonb_agg(CASE WHEN n.q_nueva IS NULL THEN i.item
                                             ELSE i.item || jsonb_build_object('q_es', n.q_nueva, 'a_es', n.a_nueva) END ORDER BY i.pos)
                         FROM jsonb_array_elements(s.value->'items') WITH ORDINALITY AS i(item, pos)
                         LEFT JOIN faq_nueva n ON i.item->>'q_es' = n.q_vieja AND i.item->>'a_es' = n.a_vieja)),
           updated_at = NOW()
     WHERE s.key = 'faq_seller_page';
  END IF;
  RAISE WARNING 'Preguntas frecuentes del recomendador: % de 10 actualizadas', cambiadas;
END
$m$;
