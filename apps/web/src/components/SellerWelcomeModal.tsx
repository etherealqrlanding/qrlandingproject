import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError, type SellerPublicInfo } from '../lib/api';
import { clearRef } from '../lib/referral';
import SellerWelcomeCard from './SellerWelcomeCard';
import { useOnlinePayments } from '../lib/usePaymentMethods';
import BackClose from './BackClose';

interface Props {
  code: string;
  onClose: () => void;
}

export default function SellerWelcomeModal({ code, onClose }: Props) {
  const { t } = useTranslation();
  const [info, setInfo] = useState<SellerPublicInfo | null>(null);
  const { cardOn, pixOn } = useOnlinePayments(info?.card_enabled);
  const [failed, setFailed] = useState(false);
  const [inactive, setInactive] = useState(false);
  const backdropRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    api.checkout.sellerInfo(code)
      .then(setInfo)
      .catch((err) => {
        if (err instanceof ApiError && err.status === 410) {
          setInactive(true);
          clearRef();
        } else {
          setFailed(true);
        }
      });
  }, [code]);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [onClose]);

  // Bloquea el scroll del fondo mientras el modal está abierto — el que tiene
  // que scrollear es el cartel (si no entra completo), no la página de atrás.
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = prev; };
  }, []);

  if (failed) return null;

  if (inactive) {
    return (
      <div
        ref={backdropRef}
        className="fixed inset-0 z-50 overflow-y-auto flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm animate-modal-backdrop"
        onClick={(e) => { if (e.target === backdropRef.current) onClose(); }}
      >
        <BackClose onClose={onClose} />
        <div className="relative w-full sm:max-w-sm rounded-2xl border border-amber-500/20 bg-[#0d0a0a] shadow-2xl overflow-hidden animate-modal-panel">
          <div className="h-0.5 w-full bg-gradient-to-r from-transparent via-amber-500/60 to-transparent" />
          <div className="p-6 pb-8 sm:pb-6">
            <div className="flex items-center justify-between mb-5">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/30 bg-amber-500/10 px-3 py-1 text-xs font-medium text-amber-400">
                <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden>
                  <path d="M5 1L9.5 9H0.5L5 1Z" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round"/>
                  <path d="M5 4.5v2" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round"/>
                  <circle cx="5" cy="7.5" r="0.5" fill="currentColor"/>
                </svg>
                {t('seller_inactive.title')}
              </span>
              <button
                onClick={onClose}
                aria-label="Cerrar"
                className="text-cream/30 hover:text-cream/70 transition-colors text-lg leading-none"
              >
                ×
              </button>
            </div>
            <p className="text-sm text-cream/70 leading-relaxed mb-6">
              {t('seller_inactive.message')}
            </p>
            <button
              onClick={onClose}
              className="w-full rounded-lg border border-amber-500/30 px-4 py-3 text-sm font-semibold text-amber-400 hover:bg-amber-500/10 transition-colors"
            >
              {t('seller_inactive.cta')}
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      ref={backdropRef}
      className="fixed inset-0 z-50 overflow-y-auto flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm animate-modal-backdrop"
      onClick={(e) => { if (e.target === backdropRef.current) onClose(); }}
    >
      <BackClose onClose={onClose} />
      <div className="relative w-full sm:max-w-sm rounded-2xl border border-gold/20 bg-[#0d0a0a] shadow-2xl overflow-hidden animate-modal-panel">
        {info ? (
          <SellerWelcomeCard
            welcomeMode={info.welcome_mode}
            publicName={info.public_name}
            kind={info.kind}
            isPermanent={info.is_permanent}
            cardOn={cardOn}
            pixOn={pixOn}
            onClose={onClose}
          />
        ) : (
          <>
            <div className="h-0.5 w-full bg-gradient-to-r from-transparent via-gold/60 to-transparent" />
            <div className="p-5 pb-6 sm:pb-5 space-y-3 animate-pulse">
              <div className="h-6 w-1/2 rounded bg-white/5" />
              <div className="h-4 w-full rounded bg-white/5 mt-4" />
              <div className="h-4 w-5/6 rounded bg-white/5" />
            </div>
          </>
        )}
      </div>
    </div>
  );
}
