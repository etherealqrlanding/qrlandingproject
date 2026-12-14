-- ─────────────────────────────────────────────────────────
-- Corrige el FAQ del portal del recomendador: decía que la comisión es "un porcentaje fijo del total de cada
-- venta", pero desde la migración 081 la comisión online se calcula solo sobre el servicio (adultos y menores),
-- sin el traslado.
--
-- Solo reemplaza la frase si sigue EXACTAMENTE como la sembró la migración 023: si el admin ya la editó desde el
-- panel (Contenido), no se toca. Se puede correr dos veces (la segunda ya no encuentra la frase vieja).
-- No toca comisiones, netos ni tipos de cambio.
-- ─────────────────────────────────────────────────────────

UPDATE settings
   SET value = replace(
         value::text,
         'Tu comisión es un porcentaje fijo del total de cada venta.',
         'Tu comisión es un porcentaje fijo del valor del servicio de cada venta (adultos y menores), sin contar el traslado. En efectivo, tu ganancia es lo que cobrás menos el neto que nos rendís.'
       )::jsonb
 WHERE key = 'faq_seller_page'
   AND value::text LIKE '%Tu comisión es un porcentaje fijo del total de cada venta.%';
