// Las fechas salían como 2026-12-13 en emails y avisos y como 13/12/2026 en las pantallas.
// Se convierte el texto ya armado, así vale para todas las plantillas. No toca fechas que formen
// parte de una dirección (precedidas por "/", "=" o "-") ni de un identificador.
export function fechasLegibles(text: string): string {
  return text.replace(/(?<![\w/=.-])(20\d{2})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])(?![\w-])/g, '$3/$2/$1');
}
