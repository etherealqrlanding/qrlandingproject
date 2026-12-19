// El nombre de una cuenta de recomendador suele venir como "Hotel Carsson - Conserjería": el lugar y, después del
// guion, el sector o la persona. Para mostrarlo se separa en el nombre principal (grande) y el detalle (más chico).
export function splitAccountName(name: string): { main: string; detail: string | null } {
  const clean = (name ?? '').trim();
  const m = clean.match(/^(.+?)\s+[-–—]\s+(.+)$/);
  if (!m) return { main: clean, detail: null };
  return { main: m[1].trim(), detail: m[2].trim() || null };
}
