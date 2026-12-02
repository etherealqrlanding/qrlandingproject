import { useTranslation } from 'react-i18next';

const LANGS = [
  { code: 'es', label: 'ES' },
  { code: 'en', label: 'EN' },
  { code: 'pt', label: 'PT' },
] as const;

// Selector de idioma en forma de píldora: las tres opciones pegadas dentro de un mismo borde redondeado y la
// activa resaltada en dorado (mismo lenguaje visual que la barra inferior). Antes eran tres textos muy separados.
export default function LanguageSwitcher({ className = '' }: { className?: string }) {
  const { i18n } = useTranslation();
  const current = i18n.resolvedLanguage ?? 'es';

  return (
    <div
      role="group"
      aria-label="Idioma"
      className={`inline-flex items-center gap-0.5 rounded-full border border-cream/15 bg-cream/[0.03] p-0.5 ${className}`}
    >
      {LANGS.map((l) => {
        const active = current === l.code;
        return (
          <button
            key={l.code}
            type="button"
            onClick={() => i18n.changeLanguage(l.code)}
            aria-label={`Cambiar idioma a ${l.label}`}
            aria-current={active}
            className={`h-7 min-w-[2.25rem] rounded-full px-2 text-[11px] font-medium uppercase tracking-wider transition-all duration-150 active:scale-95 ${
              active
                ? 'border border-gold/60 bg-gold/15 text-gold'
                : 'border border-transparent text-cream/55 hover:text-gold'
            }`}
          >
            {l.label}
          </button>
        );
      })}
    </div>
  );
}
