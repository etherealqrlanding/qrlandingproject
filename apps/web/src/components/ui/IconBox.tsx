import type { LucideIcon } from 'lucide-react';

type Tone = 'gold' | 'emerald' | 'red' | 'neutral';
const TONES: Record<Tone, string> = {
  gold: 'border-gold/35 bg-gold/10 text-gold',
  emerald: 'border-emerald-400/35 bg-emerald-400/10 text-emerald-300',
  red: 'border-bordeaux-light/45 bg-bordeaux-light/10 text-bordeaux-light',
  neutral: 'border-cream/15 bg-cream/[0.03] text-cream/60',
};

/** Botón cuadrado con borde y un ícono en el medio: el mismo recurso visual que la navegación. */
export default function IconBox({ icon: Icon, tone = 'gold', size = 'md', className = '' }: Readonly<{
  icon: LucideIcon; tone?: Tone; size?: 'sm' | 'md'; className?: string;
}>) {
  const dims = size === 'sm' ? 'h-8 w-8 rounded-lg' : 'h-10 w-10 rounded-xl';
  return (
    <span className={`flex shrink-0 items-center justify-center border ${dims} ${TONES[tone]} ${className}`} aria-hidden>
      <Icon className={size === 'sm' ? 'h-4 w-4' : 'h-5 w-5'} strokeWidth={1.8} />
    </span>
  );
}
