import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { CircleHelp, Clock, Play } from 'lucide-react';
import RotatingSubtitle from '../../components/ui/RotatingSubtitle';
import ModalClose from '../../components/ModalClose';
import BackClose from '../../components/BackClose';
import IconBox from '../../components/ui/IconBox';
import { useSellerAuth } from '../../hooks/useSellerAuth';
import { AUDIENCE_LABEL, visibleGuideVideos, type GuideVideo } from '../../lib/guideVideos';

/** Etiqueta de a quién le sirve el video (los generales van en gris; los de una función, en dorado). */
function AudienceTag({ video }: Readonly<{ video: GuideVideo }>) {
  const general = video.audience === 'todos';
  return (
    <span className={`rounded-full border px-2 py-0.5 text-[10px] font-medium uppercase tracking-wider ${general ? 'border-cream/15 text-cream/50' : 'border-gold/40 bg-gold/10 text-gold-soft'}`}>
      {AUDIENCE_LABEL[video.audience]}
    </span>
  );
}

function VideoCard({ video, onOpen }: Readonly<{ video: GuideVideo; onOpen: () => void }>) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className="group text-left overflow-hidden rounded-2xl border border-gold/20 bg-ink-soft/40 transition hover:border-gold/50 hover:-translate-y-0.5 active:scale-[0.99] focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold"
    >
      <div className="relative aspect-video bg-ink">
        <img src={video.poster} alt="" loading="lazy" className="absolute inset-0 h-full w-full object-cover opacity-90 transition duration-500 group-hover:scale-[1.03]" />
        <div className="absolute inset-0 bg-gradient-to-t from-ink/70 via-transparent to-transparent" />
        <span className="absolute bottom-1.5 left-1.5 flex h-8 w-8 items-center justify-center rounded-full sm:bottom-2 sm:left-2 sm:h-10 sm:w-10 border border-gold/60 bg-ink/75 text-gold shadow-lg backdrop-blur-sm transition group-hover:scale-110 group-hover:bg-gold group-hover:text-ink">
          <Play className="h-4 w-4 translate-x-px" fill="currentColor" strokeWidth={0} aria-hidden />
        </span>
        <span className="absolute bottom-1.5 right-1.5 inline-flex items-center gap-1 rounded-md bg-ink/80 px-1.5 py-0.5 text-[10px] sm:bottom-2 sm:right-2 sm:text-[11px] font-medium text-cream/90">
          <Clock className="h-3 w-3" strokeWidth={2} aria-hidden /> {video.duration}
        </span>
      </div>
      <div className="p-2.5 sm:p-4">
        <AudienceTag video={video} />
        <h2 className="mt-1.5 font-display text-base leading-tight text-cream sm:mt-2 sm:text-xl">{video.title}</h2>
        <p className="mt-1 line-clamp-3 text-xs text-cream/60 sm:line-clamp-none sm:text-sm">{video.summary}</p>
      </div>
    </button>
  );
}

function VideoModal({ video, onClose }: Readonly<{ video: GuideVideo; onClose: () => void }>) {
  const player = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-ink/90 backdrop-blur-sm animate-modal-backdrop" onClick={onClose} role="dialog" aria-modal="true" aria-label={video.title}>
      <BackClose onClose={onClose} />
      <div className="flex min-h-full items-center justify-center p-3 md:p-8">
        <div className="relative w-full max-w-4xl overflow-hidden rounded-2xl border border-gold/25 bg-ink-soft shadow-2xl shadow-black/60" onClick={(e) => e.stopPropagation()}>
          <ModalClose onClose={onClose} />
          <video
            ref={player}
            src={video.src}
            poster={video.poster}
            controls
            autoPlay
            playsInline
            preload="metadata"
            className="aspect-video w-full bg-black"
          >
            Tu navegador no puede reproducir este video.
          </video>
          <div className="p-4 md:p-6">
            <AudienceTag video={video} />
            <h2 className="mt-2 font-display text-2xl text-cream md:text-3xl">{video.title}</h2>
            <p className="mt-1 text-sm text-cream/60">{video.summary}</p>
            <p className="mt-4 text-xs font-medium uppercase tracking-widest text-gold-soft">Qué vas a aprender</p>
            <ul className="mt-2 space-y-1.5">
              {video.learn.map((l) => (
                <li key={l} className="flex gap-2.5 text-sm text-cream/80">
                  <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rotate-45 bg-gold" aria-hidden />
                  {l}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function SellerGuide() {
  const { me } = useSellerAuth();
  const [open, setOpen] = useState<GuideVideo | null>(null);
  const videos = visibleGuideVideos(me);

  return (
    <div className="p-4 md:p-8 max-w-5xl">
      <header className="mb-4 md:mb-6">
        <h1 className="font-display text-[1.65rem] md:text-4xl text-cream">Guía</h1>
        <RotatingSubtitle
          lines={[
            'Videos cortos para sacarle el jugo al portal, paso a paso',
            'Solo ves los que corresponden a las funciones de tu cuenta',
            'Con voz, subtítulos y tarjetas con lo que tenés que tener en cuenta',
          ]}
        />
      </header>

      <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-3">
        {videos.map((v) => <VideoCard key={v.id} video={v} onOpen={() => setOpen(v)} />)}
      </div>

      <div className="mt-8 flex items-center gap-3 rounded-2xl border border-gold/15 bg-ink-soft/30 p-4 text-sm text-cream/70">
        <IconBox icon={CircleHelp} size="sm" />
        <p>
          ¿Te quedó alguna duda? Mirá las preguntas frecuentes en{' '}
          <Link to="/seller/ayuda" className="text-gold underline decoration-gold/40 underline-offset-2 hover:decoration-gold">Ayuda</Link>.
        </p>
      </div>

      {open && <VideoModal video={open} onClose={() => setOpen(null)} />}
    </div>
  );
}
