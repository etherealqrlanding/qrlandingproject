// Llevar la pantalla hasta un aviso de error (regla pura, sin DOM, testeable).
//
// Por qué: muchos avisos ("no se puede eliminar porque tiene ventas", "falta el hotel"…) aparecen lejos del botón
// que se apretó, arriba de la página o del formulario. Si no se ven, la persona cree que la acción salió bien o no
// sabe qué completar. Solo se desplaza si el aviso NO se ve entero: si ya está a la vista, no mueve nada.

export interface Box { top: number; bottom: number }

/** Margen para que el aviso no quede pegado a un borde ni debajo de una barra fija. */
const MARGEN = 16;

export function avisoVisible(box: Box, altoPantalla: number): boolean {
  return box.top >= MARGEN && box.bottom <= altoPantalla - MARGEN;
}

/** De los avisos nuevos, el primero de arriba (en un formulario, el primer problema a resolver). */
export function primerAviso<T extends { box: Box }>(avisos: T[]): T | null {
  return avisos.reduce<T | null>((min, a) => (min == null || a.box.top < min.box.top ? a : min), null);
}
