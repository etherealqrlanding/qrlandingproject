// Un solo formato de fecha y de montos en toda la app (antes convivían 2026-12-13 y 13/12/2026,
// "USD 12470" y "ARS 40,901,600").
export function fechaCorta(iso: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? '');
  return m ? `${m[3]}/${m[2]}/${m[1]}` : iso ?? '';
}

/** USD con separador de miles según el idioma de la página. */
export function montoUsd(n: number | string, lang: string): string {
  return Number(n).toLocaleString(lang.startsWith('en') ? 'en-US' : 'es-AR', { maximumFractionDigits: 2 });
}

/** Número de reserva para mostrar: "#1042". Si falta (datos viejos en caché), cae a un pedazo del código largo. */
export function numeroReserva(n: number | null | undefined, publicId?: string): string {
  if (n != null) return `#${n}`;
  return publicId ? publicId.slice(0, 8).toUpperCase() : '—';
}
