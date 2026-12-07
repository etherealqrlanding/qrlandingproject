import type { LucideIcon } from 'lucide-react';

export interface TabDef<T extends string> { id: T; label: string; icon?: LucideIcon }

// Pestañas en forma de píldora dentro de una barra con borde (en celular se desliza de costado). Reemplaza a las
// pestañas subrayadas: el activo lleva borde y fondo dorados, igual que la navegación.
export default function Tabs<T extends string>({ tabs, value, onChange, className = '' }: Readonly<{
  tabs: TabDef<T>[]; value: T; onChange: (id: T) => void; className?: string;
}>) {
  return (
    <div role="tablist" className={`flex flex-wrap lg:flex-nowrap gap-1 lg:overflow-x-auto rounded-2xl border border-gold/15 bg-ink-soft/40 p-1 shadow-md shadow-black/15 [scrollbar-width:none] ${className}`}>
      {tabs.map(({ id, label, icon: Icon }) => {
        const active = id === value;
        return (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(id)}
            className={`flex shrink-0 items-center gap-1.5 rounded-xl border px-3.5 py-2 text-sm font-medium whitespace-nowrap transition duration-150 active:scale-[0.97] ${
              active
                ? 'border-gold/50 bg-gold/15 text-gold shadow-[0_0_14px_-6px_rgba(200,168,90,0.6)]'
                : 'border-transparent text-cream/60 hover:text-cream hover:bg-cream/[0.04]'
            }`}
          >
            {Icon && <Icon className="h-4 w-4" strokeWidth={1.8} aria-hidden />}
            {label}
          </button>
        );
      })}
    </div>
  );
}
