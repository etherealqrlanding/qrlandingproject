// Píldora de estado "Activo / Inactivo" (recomendadores, admins…): punto verde o gris.
export default function ActiveBadge({ active }: Readonly<{ active: boolean }>) {
  return active ? (
    <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-emerald-400/30 bg-emerald-400/10 px-2.5 py-0.5 text-[11px] font-medium text-emerald-300">
      <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" aria-hidden /> Activo
    </span>
  ) : (
    <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-cream/15 bg-cream/[0.04] px-2.5 py-0.5 text-[11px] font-medium text-cream/45">
      <span className="h-1.5 w-1.5 rounded-full bg-cream/30" aria-hidden /> Inactivo
    </span>
  );
}
