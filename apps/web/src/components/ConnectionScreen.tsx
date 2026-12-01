import { useTranslation } from 'react-i18next';
import Logo from './Logo';
import LanguageSwitcher from './LanguageSwitcher';

/** Sin servidor no se puede validar el código del recomendador: se dice la verdad y se reintenta. */
export default function ConnectionScreen({ onRetry }: { onRetry: () => void }) {
  const { t } = useTranslation();
  return (
    <div className="min-h-[100dvh] flex flex-col items-center justify-center bg-ink px-6 text-center">
      <div className="fixed top-5 right-6 z-10"><LanguageSwitcher /></div>
      <Logo className="h-16 md:h-20 w-auto" />
      <h1 className="mt-6 font-display text-2xl md:text-3xl text-cream">{t('gate.offline_title')}</h1>
      <p className="mt-3 max-w-sm text-sm text-cream/70">{t('gate.offline_message')}</p>
      <button type="button" onClick={onRetry} className="btn-primary mt-6">{t('gate.offline_retry')}</button>
    </div>
  );
}
