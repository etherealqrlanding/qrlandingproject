import type { ReactNode } from 'react';

/** Bloque de pasajeros (07/12, pedido de Agus): una fila por tipo con el nombre y la edad a la
 *  izquierda y el selector a la derecha, siempre alineados. Antes iban tres selectores en media
 *  columna y las etiquetas con edades ("Menores (3 a 10 años)") se partían en tres renglones. */
export type PaxRow = { key: string; label: string; hint?: string | null; required?: boolean; stepper: ReactNode };

export default function PaxRows({ title, rows, note }: Readonly<{ title: string; rows: PaxRow[]; note?: ReactNode }>) {
  return (
    <div>
      <p className="mb-1.5 text-[13px] sm:text-sm font-medium text-cream/80">{title}</p>
      <div className="rounded-xl border border-gold/15 bg-ink/30 divide-y divide-gold/10">
        {rows.map((r) => (
          <div key={r.key} className="flex items-center justify-between gap-4 px-4 py-2.5">
            <div className="min-w-0">
              <span className="block text-sm text-cream/90">{r.label}{r.required && <span className="text-gold"> *</span>}</span>
              {r.hint && <p className="text-[11px] text-cream/40">{r.hint}</p>}
            </div>
            <div className="w-32 shrink-0">{r.stepper}</div>
          </div>
        ))}
      </div>
      {note && <p className="mt-2 text-[11px] text-cream/40 italic">{note}</p>}
    </div>
  );
}
