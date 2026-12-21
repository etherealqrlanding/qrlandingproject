/**
 * Esquina de fileteado (estilo porteño) para los carteles, dibujada para la esquina superior izquierda; las otras tres
 * se obtienen espejándola con `-scale-x-100`, `-scale-y-100` o `-scale-100`. Trazo dorado fino, sin relleno.
 */
export default function Filete({ className = '' }: Readonly<{ className?: string }>) {
  return (
    <svg viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth="0.8" strokeLinecap="round" strokeLinejoin="round" className={`text-gold/55 ${className}`} aria-hidden>
      {/* Escuadra con la esquina redondeada */}
      <path d="M3 44V13C3 7.5 7.5 3 13 3H44" />
      {/* Arco interior paralelo */}
      <path d="M8 38V17C8 12 12 8 17 8H38" opacity="0.5" />
      {/* Voluta principal */}
      <path d="M14 14c0-5 7-6 9-2 2 4-3 7-6 5-2-1.5-1-4 1-4" />
      {/* Hojas que salen de la voluta hacia los dos lados */}
      <path d="M25 11c4-1 8 0 10 3-4 1-8 0-10-3Z" />
      <path d="M11 25c-1 4 0 8 3 10 1-4 0-8-3-10Z" />
      {/* Brote y puntos */}
      <path d="M38 8c2 0 4 1 5 3" />
      <path d="M8 38c0 2 1 4 3 5" />
      <circle cx="20" cy="20" r="0.9" fill="currentColor" stroke="none" />
    </svg>
  );
}

/**
 * Las cuatro esquinas de fileteado para el borde de una caja. La caja tiene que ser `relative`. Las esquinas se apoyan sobre
 * el borde (apenas desbordan) y solo invaden unos píxeles hacia adentro, así no pisan el contenido.
 */
export function FileteCorners({ className = 'h-8 w-8 sm:h-10 sm:w-10' }: Readonly<{ className?: string }>) {
  return (
    <>
      <Filete className={`pointer-events-none absolute -left-1 -top-1 ${className}`} />
      <Filete className={`pointer-events-none absolute -right-1 -top-1 -scale-x-100 ${className}`} />
      <Filete className={`pointer-events-none absolute -bottom-1 -left-1 -scale-y-100 ${className}`} />
      <Filete className={`pointer-events-none absolute -bottom-1 -right-1 -scale-100 ${className}`} />
    </>
  );
}
