import { useTranslation } from 'react-i18next';
import { SELLER_KINDS } from '../lib/sellerKinds';
import { welcomeView } from '../lib/sellerWelcome';
import { howToBookStep3 } from '../lib/paymentCopy';
import PaymentMethods from './PaymentMethods';
import Logo from './Logo';
import Filete from './Filete';
import LanguageSwitcher from './LanguageSwitcher';

interface Props {
  welcomeMode: string | null | undefined;
  publicName: string | null | undefined;
  /** Solo elige los pasos de "¿Qué podés hacer?"; nunca se muestra como etiqueta. */
  kind: string | null | undefined;
  isPermanent: boolean;
  cardOn: boolean;
  pixOn: boolean;
  /** Sin onClose (vista previa del panel) el botón queda inerte. */
  onClose?: () => void;
}

/**
 * Cuerpo del cartel que ve el pasajero al escanear el QR de un recomendador. Lo usan la landing (SellerWelcomeModal) y la
 * vista previa del alta en el panel, para que lo que el admin ve sea exactamente lo que verá el pasajero.
 * El nombre aparece UNA sola vez (dentro del mensaje, solo en "hotel"); el nombre interno y el Perfil no se muestran.
 */
export default function SellerWelcomeCard({ welcomeMode, publicName, kind, isPermanent, cardOn, pixOn, onClose }: Readonly<Props>) {
  const { t, i18n } = useTranslation();
  const view = welcomeView(welcomeMode, publicName);
  // Perfil reconocido → pasos a medida; si no, genéricos.
  const profileKey = SELLER_KINDS.some((k) => k.value === kind) ? (kind as string) : 'default';

  return (
    <>
      <div className="h-0.5 w-full bg-gradient-to-r from-transparent via-gold/60 to-transparent" />
      <div className="relative px-7 pt-6 pb-6">
        {/* Fileteado: marco dorado fino y esquinas ornamentadas, como el borde del flyer. */}
        <div className="pointer-events-none absolute inset-2 rounded-lg border border-gold/15" aria-hidden />
        <Filete className="pointer-events-none absolute left-1.5 top-1.5 h-10 w-10" />
        <Filete className="pointer-events-none absolute right-1.5 top-1.5 h-10 w-10 -scale-x-100" />
        <Filete className="pointer-events-none absolute bottom-1.5 left-1.5 h-10 w-10 -scale-y-100" />
        <Filete className="pointer-events-none absolute bottom-1.5 right-1.5 h-10 w-10 -scale-100" />

        <div className="relative">
          {onClose && (
            <button onClick={onClose} aria-label="Cerrar" className="absolute -right-3 -top-3 z-10 text-cream/30 hover:text-cream/70 transition-colors text-lg leading-none">×</button>
          )}

          {/* Marca: para que el pasajero entienda de qué sitio es el cartel. */}
          <div className="flex justify-center pb-3">
            <Logo className="h-14 w-auto" />
          </div>

          {/* El cartel tapa la barra del sitio: el idioma se cambia desde acá (ES/EN/PT, se recuerda para la próxima visita). */}
          <div className="flex justify-center mb-3">
            <LanguageSwitcher />
          </div>

          {view.badgeKey && (
            <div className="flex justify-center mb-3">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-gold/30 bg-gold/10 px-3 py-1 text-xs font-medium text-gold">
                <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden>
                  <path d="M2 5l2 2 4-4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                {t(view.badgeKey)}
              </span>
            </div>
          )}

          <p className="text-sm text-cream/90 leading-snug text-center mb-3">{t(view.messageKey, { name: view.name ?? '' })}</p>

          {/* Divisor con rombo central, en rojo y dorado. */}
          <div className="flex items-center gap-2 mb-3" aria-hidden>
            <span className="h-px flex-1 bg-gradient-to-r from-transparent to-bordeaux/40" />
            <span className="h-1 w-1 rotate-45 bg-gold/70" />
            <span className="h-px flex-1 bg-gradient-to-l from-transparent to-bordeaux/40" />
          </div>

          <p className="text-[10px] uppercase tracking-[0.25em] text-gold-soft mb-2 text-center">{t('seller_welcome.steps_title')}</p>
          <div className="space-y-1.5 mb-3">
            {(['step1', 'step2', 'step3'] as const).map((key, i) => {
              // El paso 3 refleja los medios REALMENTE habilitados para esta cuenta, no el perfil.
              const stepText = key === 'step3'
                ? howToBookStep3(t, i18n.language, { cardOn, pixOn }, isPermanent)
                : t(`seller_welcome.steps.${profileKey}.${key}`);
              return (
                <div key={key} className="flex items-center gap-2.5">
                  <span className="flex-shrink-0 h-4 w-4 rounded-full border border-gold/30 bg-bordeaux-deep/60 flex items-center justify-center text-[9px] font-semibold text-gold-soft">{i + 1}</span>
                  <span className="text-xs text-cream/80 leading-snug">{stepText}</span>
                </div>
              );
            })}
          </div>

          <PaymentMethods variant="detailed" className="mb-4" showCash={isPermanent} showCard={cardOn} showPix={pixOn} />

          <button
            type="button"
            onClick={onClose}
            className="w-full rounded-lg bg-gold px-4 py-2.5 text-sm font-semibold text-ink hover:bg-gold/90 transition-colors"
          >
            {t('seller_welcome.cta')}
          </button>
        </div>
      </div>

      {/* Cinta roja al pie, como la del flyer. */}
      <div className="bg-bordeaux-deep/70 border-t border-gold/20 py-1 text-center text-[9px] uppercase tracking-[0.3em] text-gold-soft/80">
        tangoqr.net
      </div>
    </>
  );
}
