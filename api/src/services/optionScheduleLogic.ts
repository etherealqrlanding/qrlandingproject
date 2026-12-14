// Horarios EFECTIVOS de un tier a partir de los 4 horarios configurados una sola vez por casa y los
// checks del propio tier (has_dinner / show_only_time_enabled). Pura: sin base ni config.
//
// El show de una cena empieza a la misma hora que el "solo show" de la casa (ya cargado en
// `show_only_time_es`), así que un tier con cena muestra también esa hora sin cargarla dos veces
// (pedido del 14/12: "Cena desde 19:00 · Show desde 20:15 · Traslado entre…"). El traslado sigue
// siendo el de la cena; si el tier además tiene el check de solo show, se suma su ventana.
export function resolveOptionSchedule(
  product: {
    dinner_show_time_es: string | null;
    show_only_time_es: string | null;
    dinner_transfer_window_es: string | null;
    show_only_transfer_window_es: string | null;
  },
  option: { has_dinner: boolean; show_only_time_enabled: boolean },
): { pickup_window_es: string | null; dinner_time_es: string | null; show_time_es: string | null } {
  const dinner_time_es = option.has_dinner ? product.dinner_show_time_es : null;
  // Si el texto de la cena ya menciona el show ("Cena desde 20:00. Show desde 22:00."), no se repite.
  const dinnerAlreadyHasShow = option.has_dinner && !option.show_only_time_enabled && /show/i.test(product.dinner_show_time_es ?? '');
  const showVisible = (option.has_dinner || option.show_only_time_enabled) && !dinnerAlreadyHasShow;
  const show_time_es = showVisible ? product.show_only_time_es : null;
  const pickupParts = [
    option.has_dinner ? product.dinner_transfer_window_es : null,
    option.show_only_time_enabled ? product.show_only_transfer_window_es : null,
  ].filter((v): v is string => Boolean(v));
  return {
    dinner_time_es,
    show_time_es,
    pickup_window_es: pickupParts.length > 0 ? pickupParts.join(' · ') : null,
  };
}
