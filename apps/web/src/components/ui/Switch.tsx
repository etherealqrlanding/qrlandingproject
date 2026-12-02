// Interruptor (encendido/apagado) para configuraciones. Mismo gesto que los demás controles: degradé y brillo
// suaves cuando está prendido. `tone="red"` es para cosas que "paran" algo (por ejemplo el modo mantenimiento).
export default function Switch({ on, onToggle, disabled, tone = 'gold', title, label }: Readonly<{
  on: boolean; onToggle: () => void; disabled?: boolean; tone?: 'gold' | 'red'; title?: string; label?: string;
}>) {
  const onCls = tone === 'red'
    ? 'border-red-400/60 bg-gradient-to-b from-red-400 to-red-600 shadow-[0_0_14px_-4px_rgba(239,68,68,0.7)]'
    : 'border-gold/60 bg-gradient-to-b from-gold-soft to-gold shadow-[0_0_14px_-4px_rgba(200,168,90,0.7)]';
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      title={title}
      disabled={disabled}
      onClick={onToggle}
      className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer items-center rounded-full border transition-all duration-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-gold/50 active:scale-95 disabled:cursor-not-allowed disabled:opacity-40 ${
        on ? onCls : 'border-cream/20 bg-ink/60 shadow-inner shadow-black/40'
      }`}
    >
      <span className={`inline-block h-5 w-5 rounded-full bg-cream shadow-md shadow-black/40 transition-transform duration-200 ${on ? 'translate-x-[1.35rem]' : 'translate-x-0.5'}`} />
    </button>
  );
}
