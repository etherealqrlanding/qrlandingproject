// Acordeón de los servicios de una casa (página del cliente y Catálogo del recomendador). Pura, con test.
// Abiertas todas a la vez obligaban a bajar muchísimo, sobre todo en el celular. Se dejan hasta DOS abiertas para
// poder comparar dos servicios; al abrir la tercera se cierra la que lleva más tiempo abierta.

export const MAX_OPEN_CARDS = 2;

/** Abre una tarjeta. La lista va de la que se abrió primero a la última; si ya estaba abierta no cambia nada. */
export function openCard(open: number[], id: number): number[] {
  return open.includes(id) ? open : [...open, id].slice(-MAX_OPEN_CARDS);
}

/** Tocar el encabezado: abre la cerrada, cierra la abierta. */
export function toggleCard(open: number[], id: number): number[] {
  return open.includes(id) ? open.filter((x) => x !== id) : openCard(open, id);
}

/** Cómo arranca la casa: abierto el servicio que ya se venía eligiendo (el de la home). Sin elección previa, todas
 *  cerradas, salvo que la casa tenga un solo servicio: ahí no hay nada que comparar y sería un toque de más. */
export function initialOpenCards(optionIds: number[], requestedId?: number | null): number[] {
  if (requestedId != null && optionIds.includes(requestedId)) return [requestedId];
  return optionIds.length === 1 ? [optionIds[0]] : [];
}
