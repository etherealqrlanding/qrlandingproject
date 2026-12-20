import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { useHotels } from '../lib/hotels';
import { useIsPhone } from '../lib/useIsPhone';
import BackClose from './BackClose';
import { Search, X } from 'lucide-react';

interface Props {
  hotel: string;
  room: string;
  onHotelChange: (v: string) => void;
  onRoomChange: (v: string) => void;
  lang?: 'es' | 'en' | 'pt';
  /** El aviso de "solo estos hoteles / punto de encuentro" ya lo muestra quien lo contiene (TransferSection). */
  hideListedNote?: boolean;
}

// Buscador de hotel + habitación, con la lista de hoteles habilitados para pickup.
// Extraído de TransferSection para poder reusarlo también al EDITAR el hotel de un
// traslado que ya está activo (no solo al activarlo por primera vez).
export default function HotelPicker({ hotel, room, onHotelChange, onRoomChange, lang = 'es', hideListedNote = false }: Props) {
  const { byNeighborhood: HOTELS_BY_NEIGHBORHOOD, all: ALL_HOTELS, loaded: hotelsLoaded } = useHotels();
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  // Barrio elegido en los botones del selector (null = todos): atajo para llegar rápido al hotel.
  const [zone, setZone] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const phone = useIsPhone();
  // Celular: la lista se abre en una hoja a pantalla completa (ver más abajo). Se acomoda al área que deja el
  // teclado del navegador (visualViewport), así la lista nunca queda tapada por él.
  const [vv, setVv] = useState<{ top: number; height: number }>({ top: 0, height: typeof window !== 'undefined' ? window.innerHeight : 600 });
  const sheetOpen = phone && open;
  useEffect(() => {
    if (!sheetOpen) return;
    const medir = () => {
      const v = window.visualViewport;
      setVv({ top: v?.offsetTop ?? 0, height: v?.height ?? window.innerHeight });
    };
    medir();
    window.visualViewport?.addEventListener('resize', medir);
    window.visualViewport?.addEventListener('scroll', medir);
    window.addEventListener('resize', medir);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.visualViewport?.removeEventListener('resize', medir);
      window.visualViewport?.removeEventListener('scroll', medir);
      window.removeEventListener('resize', medir);
      document.body.style.overflow = prev;
    };
  }, [sheetOpen]);
  // El dropdown se porta a document.body (position: fixed) porque a veces vive dentro
  // de un <Collapse>, que necesita overflow-hidden para animar su alto -- eso recortaría
  // cualquier menú posicionado absoluto que se salga de esa caja.
  const [dropdownRect, setDropdownRect] = useState<{ top: number; left: number; width: number; maxH: number } | null>(null);

  useEffect(() => {
    if (!open || phone) return;
    const updateRect = () => {
      const el = inputRef.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      // Con el teclado del celular abierto la pantalla útil es más baja: el menú no se pasa de ahí.
      const viewH = window.visualViewport?.height ?? window.innerHeight;
      setDropdownRect({ top: r.bottom, left: r.left, width: r.width, maxH: Math.max(220, Math.min(viewH * 0.6, viewH - r.bottom - 12)) });
    };
    updateRect();
    window.addEventListener('scroll', updateRect, true);
    window.addEventListener('resize', updateRect);
    window.visualViewport?.addEventListener('resize', updateRect);
    return () => {
      window.removeEventListener('scroll', updateRect, true);
      window.removeEventListener('resize', updateRect);
      window.visualViewport?.removeEventListener('resize', updateRect);
    };
  }, [open, phone]);

  const filtered = useMemo(() => {
    const base = zone ? HOTELS_BY_NEIGHBORHOOD.filter((n) => n.label === zone) : HOTELS_BY_NEIGHBORHOOD;
    if (!query.trim()) return base;
    const q = query.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
    return base.map((n) => ({
      ...n,
      hotels: n.hotels.filter((h) => {
        const name = h.name.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
        const addr = h.address.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
        return name.includes(q) || addr.includes(q) || n.label.toLowerCase().includes(q);
      }),
    })).filter((n) => n.hotels.length > 0);
  }, [query, zone, HOTELS_BY_NEIGHBORHOOD]);

  const allFiltered = useMemo(
    () => ALL_HOTELS.filter((h) => {
      if (!query.trim()) return true;
      const q = query.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
      return (
        h.name.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').includes(q) ||
        h.address.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').includes(q) ||
        h.neighborhood.toLowerCase().includes(q)
      );
    }),
    [query, ALL_HOTELS],
  );

  const selectHotel = (name: string, address: string) => {
    onHotelChange(`${name} – ${address}`);
    setQuery('');
    setZone(null);
    setOpen(false);
  };

  const { i18n } = useTranslation();
  const t = i18n.getFixedT(lang);

  return (
    <div className="space-y-2">
      {!hotel && !hideListedNote && (
        <div className="rounded-md border border-gold/20 bg-ink/40 px-3 py-2 flex items-start gap-2">
          <span aria-hidden className="shrink-0">ℹ️</span>
          <p className="text-xs text-cream/70">
            {t('transfer_ui.only_listed')}
          </p>
        </div>
      )}

      {hotel ? (
        <div className="flex items-center justify-between rounded-md border border-gold/30 bg-gold/5 px-3 py-2">
          <div>
            <p className="text-sm text-cream">{hotel.split(' – ')[0]}</p>
            <p className="text-xs text-cream/50">{hotel.split(' – ').slice(1).join(' – ')}</p>
          </div>
          <button
            type="button"
            onClick={() => { onHotelChange(''); setQuery(''); inputRef.current?.focus(); }}
            className="text-xs text-cream/40 hover:text-cream ml-3"
          >
            {t('transfer_ui.change')}
          </button>
        </div>
      ) : (
        phone ? (
          <>
            {/* Celular: un campo que al tocarlo abre la hoja a pantalla completa (como el selector de casas). */}
            <button
              type="button"
              onClick={() => setOpen(true)}
              className="input w-full text-sm flex items-center gap-2 text-left text-cream/50"
            >
              <Search className="h-4 w-4 shrink-0 text-gold/70" aria-hidden />
              <span className="truncate">{t('transfer_ui.placeholder')}</span>
            </button>
            {open && createPortal(
              <div
                role="dialog"
                aria-modal="true"
                style={{ top: vv.top, height: vv.height }}
                className="fixed inset-x-0 z-[70] flex flex-col bg-ink-soft animate-modal-backdrop"
              >
                <BackClose onClose={() => { setOpen(false); setQuery(''); setZone(null); }} />
                {/* Arriba de todo, siempre a la vista: buscador (16 px para que iOS no haga zoom) y cerrar. */}
                <div className="flex items-center gap-2 border-b border-gold/15 px-3 pt-[max(0.5rem,env(safe-area-inset-top))] pb-2">
                  <div className="relative flex-1">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gold/70" aria-hidden />
                    <input
                      autoFocus
                      type="search"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      placeholder={t('transfer_ui.placeholder')}
                      className="input w-full !pl-9 !text-base !py-2"
                      autoComplete="off"
                      enterKeyHint="search"
                    />
                  </div>
                  <button
                    type="button"
                    aria-label="Cerrar"
                    onClick={() => { setOpen(false); setQuery(''); setZone(null); }}
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-cream/15 text-cream/70 active:scale-95"
                  >
                    <X className="h-4 w-4" aria-hidden />
                  </button>
                </div>
                {/* Barrios compactos: UNA sola fila que se desliza al costado, para dejarle todo el alto a los hoteles. */}
                <div className="flex gap-1.5 overflow-x-auto border-b border-gold/10 px-3 py-1.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" role="group" aria-label={t('transfer_ui.zones')}>
                  {[null, ...HOTELS_BY_NEIGHBORHOOD.map((n) => n.label)].map((z) => {
                    const active = zone === z;
                    return (
                      <button
                        key={z ?? 'all'}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setZone(z)}
                        className={`h-8 shrink-0 whitespace-nowrap rounded-full border px-3 text-xs transition ${
                          active ? 'border-gold bg-gold text-ink font-semibold' : 'border-gold/30 text-cream/80'
                        }`}
                      >
                        {z ?? t('transfer_ui.zone_all')}
                      </button>
                    );
                  })}
                </div>
                <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain pb-[env(safe-area-inset-bottom)]">
                  {filtered.length === 0 ? (
                    <p className="px-4 py-10 text-center text-sm text-cream/50">{hotelsLoaded ? t('transfer_ui.not_found') : 'Cargando hoteles…'}</p>
                  ) : (
                    filtered.map((n) => (
                      <div key={n.label}>
                        <p className="sticky top-0 z-10 border-b border-gold/10 bg-ink-soft px-3 py-1 text-[10px] font-semibold uppercase tracking-widest text-gold-soft">
                          {n.label}
                        </p>
                        {n.hotels.map((h) => (
                          <button
                            key={h.name}
                            type="button"
                            onClick={() => selectHotel(h.name, h.address)}
                            className="block w-full border-b border-cream/5 px-3 py-1.5 text-left active:bg-gold/10"
                          >
                            <span className="block truncate text-[13px] leading-tight text-cream">{h.name}</span>
                            <span className="block truncate text-[11px] leading-tight text-cream/45">{h.address}</span>
                          </button>
                        ))}
                      </div>
                    ))
                  )}
                  {allFiltered.length > 0 && query && (
                    <p className="px-3 py-2 text-[11px] text-cream/35">{t('transfer_ui.results', { count: allFiltered.length })}</p>
                  )}
                </div>
              </div>,
              document.body,
            )}
          </>
        ) : (
        <div className="relative">
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => { setQuery(e.target.value); setOpen(true); }}
            onFocus={() => setOpen(true)}
            onBlur={() => setTimeout(() => setOpen(false), 150)}
            placeholder={t('transfer_ui.placeholder')}
            className="input w-full text-sm"
            autoComplete="off"
          />
          {open && dropdownRect && createPortal(
            <div
              style={{ position: 'fixed', top: dropdownRect.top + 4, left: dropdownRect.left, width: dropdownRect.width, maxHeight: dropdownRect.maxH }}
              className="z-50 overflow-y-auto rounded-lg border border-gold/20 bg-ink-soft shadow-xl"
            >
              {/* Barrios como botones grandes que se acomodan en renglones (sin scroll lateral): en el celular
                  se tocan con el dedo y el listado baja directo a ese barrio. onMouseDown + preventDefault
                  para que el campo no pierda el foco y cierre el menú antes del toque. */}
              <div className="sticky top-0 z-10 flex flex-wrap gap-2 border-b border-gold/10 bg-ink-soft px-3 py-2.5" role="group" aria-label={t('transfer_ui.zones')}>
                {[null, ...HOTELS_BY_NEIGHBORHOOD.map((n) => n.label)].map((z) => {
                  const active = zone === z;
                  return (
                    <button
                      key={z ?? 'all'}
                      type="button"
                      aria-pressed={active}
                      onMouseDown={(e) => { e.preventDefault(); setZone(z); }}
                      className={`min-h-[40px] rounded-full border px-3.5 text-sm transition ${
                        active ? 'border-gold bg-gold text-ink font-medium' : 'border-gold/30 text-cream/80 hover:bg-gold/10'
                      }`}
                    >
                      {z ?? t('transfer_ui.zone_all')}
                    </button>
                  );
                })}
              </div>
              {filtered.length === 0 ? (
                <div className="px-4 py-8 text-center">
                  <p className="text-sm text-cream/50">
                    {hotelsLoaded ? t('transfer_ui.not_found') : 'Cargando hoteles…'}
                  </p>
                </div>
              ) : (
                filtered.map((n) => (
                  <div key={n.label}>
                    <p className="px-3 py-1.5 text-xs uppercase tracking-widest text-gold-soft bg-ink-soft/95 border-b border-gold/10">
                      {n.label}
                    </p>
                    {n.hotels.map((h) => (
                      <button
                        key={h.name}
                        type="button"
                        onMouseDown={() => selectHotel(h.name, h.address)}
                        className="w-full text-left px-4 py-2 hover:bg-gold/10 transition"
                      >
                        <span className="text-sm text-cream block">{h.name}</span>
                        <span className="text-xs text-cream/45">{h.address}</span>
                      </button>
                    ))}
                  </div>
                ))
              )}
              {allFiltered.length > 0 && query && (
                <p className="px-4 py-2 text-xs text-cream/30 border-t border-gold/10">
                  {t('transfer_ui.results', { count: allFiltered.length })}
                </p>
              )}
            </div>,
            document.body,
          )}
        </div>
        )
      )}

      <label className="block">
        <span className="block text-xs font-medium text-cream/65 mb-1">
          {t('transfer_ui.room')}
        </span>
        <input
          type="text"
          value={room}
          onChange={(e) => onRoomChange(e.target.value)}
          maxLength={80}
          placeholder={t('transfer_ui.room_placeholder')}
          className="input w-full text-sm"
          autoComplete="off"
        />
        <p className="mt-1 text-xs text-cream/40">
          {t('transfer_ui.room_help')}
        </p>
      </label>
    </div>
  );
}
