import type { InputHTMLAttributes } from 'react';
import type { LucideIcon } from 'lucide-react';

// Campo de texto con un ícono a la izquierda (mismo lenguaje visual que el resto de la app). Usa la clase
// global `.input`; cualquier className extra se suma (por ejemplo `pr-10` si hay un botón a la derecha).
export default function IconInput({ icon: Icon, className = '', ...props }: { icon: LucideIcon } & InputHTMLAttributes<HTMLInputElement>) {
  return (
    <div className="relative">
      <Icon aria-hidden className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gold/60" strokeWidth={1.8} />
      <input {...props} className={`input pl-10 ${className}`} />
    </div>
  );
}
