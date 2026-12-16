import { useEffect, useState } from 'react';
import { Download, Share, X } from 'lucide-react';
import { PWA_APPS, detectPlatform, installMode, isDismissed, type PwaApp } from '../lib/pwaLogic';

// Cartel para instalar el portal del recomendador o el panel como app en el celular (ícono en la pantalla de
// inicio, abre a pantalla completa). Solo se ve en el celular, si todavía no está instalada y no se cerró hace
// poco. Mientras está montado, le dice al navegador cuál es el manifiesto de ESTA app (recomendador o admin):
// la web pública no es instalable.
//
// Android/Chrome: botón que abre el aviso nativo. iPhone: no existe ese aviso, se explican los pasos.
// El service worker (public/sw.js) es mínimo y no guarda nada: sin conexión no funciona, a propósito.

interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

function setHead(name: string, content: string, attr: 'name' | 'rel' = 'name'): () => void {
  const el = document.createElement(attr === 'rel' ? 'link' : 'meta');
  el.setAttribute(attr, name);
  el.setAttribute(attr === 'rel' ? 'href' : 'content', content);
  el.setAttribute('data-pwa', '1');
  document.head.appendChild(el);
  return () => el.remove();
}

export default function InstallAppBanner({ app }: Readonly<{ app: PwaApp }>) {
  const cfg = PWA_APPS[app];
  const dismissKey = `tangoqr_install_dismissed_${app}`;
  const [prompt, setPrompt] = useState<InstallPromptEvent | null>(null);
  const [installed, setInstalled] = useState(false);
  const [dismissed, setDismissed] = useState(() => {
    try { const v = localStorage.getItem(dismissKey); return isDismissed(v ? Number(v) : null, Date.now()); } catch { return false; }
  });

  useEffect(() => {
    const undo = [
      setHead('manifest', cfg.manifest, 'rel'),
      setHead('apple-mobile-web-app-capable', 'yes'),
      setHead('apple-mobile-web-app-title', cfg.title),
      setHead('apple-mobile-web-app-status-bar-style', 'black'),
    ];
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
    const onPrompt = (e: Event) => { e.preventDefault(); setPrompt(e as InstallPromptEvent); };
    const onInstalled = () => { setInstalled(true); setPrompt(null); };
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      undo.forEach((f) => f());
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, [cfg.manifest, cfg.title]);

  const standalone = window.matchMedia?.('(display-mode: standalone)').matches
    || (navigator as Navigator & { standalone?: boolean }).standalone === true;
  const mode = installMode({
    platform: detectPlatform(navigator.userAgent, navigator.maxTouchPoints),
    standalone: standalone || installed,
    hasPrompt: prompt != null,
    dismissed,
  });
  if (mode === 'none') return null;

  const close = () => {
    try { localStorage.setItem(dismissKey, String(Date.now())); } catch { /* sin almacenamiento: se cierra igual */ }
    setDismissed(true);
  };
  const install = async () => {
    if (!prompt) return;
    await prompt.prompt();
    const { outcome } = await prompt.userChoice;
    setPrompt(null);
    if (outcome === 'dismissed') close();
  };

  return (
    <div className="md:hidden mx-4 mt-3 rounded-2xl border border-gold/30 bg-ink-soft p-3.5 shadow-lg shadow-black/30" role="region" aria-label="Instalar la app">
      <div className="flex items-start gap-3">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-gold/30 bg-gold/10 text-gold">
          <Download className="h-[18px] w-[18px]" strokeWidth={1.8} aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium text-cream">Instalá la app en tu celular</p>
          {mode === 'prompt' && (
            <>
              <p className="mt-0.5 text-xs text-cream/60">Un ícono en tu pantalla de inicio, sin entrar desde el navegador.</p>
              <button type="button" onClick={install} className="btn-primary mt-2.5 px-4 py-1.5 text-sm">Instalar</button>
            </>
          )}
          {mode === 'ios-steps' && (
            <ol className="mt-1 space-y-1 text-xs text-cream/65 list-decimal pl-4">
              <li>Tocá <Share className="inline h-3.5 w-3.5 text-gold-soft align-text-bottom" aria-hidden /> <strong className="text-cream/85">Compartir</strong>, abajo en Safari.</li>
              <li>Elegí <strong className="text-cream/85">Agregar a pantalla de inicio</strong>.</li>
              <li>Tocá <strong className="text-cream/85">Agregar</strong>. Listo: queda el ícono.</li>
            </ol>
          )}
          {mode === 'ios-chrome-steps' && (
            <ol className="mt-1 space-y-1 text-xs text-cream/65 list-decimal pl-4">
              <li>Tocá <Share className="inline h-3.5 w-3.5 text-gold-soft align-text-bottom" aria-hidden /> <strong className="text-cream/85">Compartir</strong>, arriba a la derecha, junto a la barra de direcciones.</li>
              <li>Elegí <strong className="text-cream/85">Agregar a pantalla de inicio</strong> (si no la ves, deslizá la lista hacia abajo).</li>
              <li>Tocá <strong className="text-cream/85">Agregar</strong>. Listo: queda el ícono.</li>
            </ol>
          )}
          {mode === 'ios-open-safari' && (
            <p className="mt-0.5 text-xs text-cream/60">Desde acá no se puede instalar. Abrí esta misma página en <strong className="text-cream/85">Safari o Chrome</strong> (en WhatsApp o Instagram, el menú ⋯ → "Abrir en el navegador") y seguí los pasos.</p>
          )}
        </div>
        <button type="button" onClick={close} aria-label="Cerrar" className="-mr-1 -mt-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-cream/40 active:bg-gold/10">
          <X className="h-4 w-4" strokeWidth={1.8} aria-hidden />
        </button>
      </div>
    </div>
  );
}
