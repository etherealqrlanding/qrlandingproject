import { useEffect, useMemo, useState } from 'react';
import { Plus, Search, X } from 'lucide-react';
import RotatingSubtitle from '../../components/ui/RotatingSubtitle';
import SimpleSelect from '../../components/SimpleSelect';
import BackClose from '../../components/BackClose';
import ActiveBadge from '../../components/ui/ActiveBadge';
import { adminApi, AdminApiError, type AdminHotel } from '../../lib/adminApi';
import { useAdminAuth } from '../../hooks/useAdminAuth';
import { confirmDialog } from '../../lib/dialogs';
import { toast } from '../../lib/toast';
import { HOTEL_ZONES } from '../../lib/hotels';

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const ZONE_OPTIONS = HOTEL_ZONES.map((z) => ({ value: z as string, label: z === 'Palermo' ? 'Palermo (tarifa propia)' : z }));

function HotelModal({ hotel, onClose, onSaved }: Readonly<{ hotel: AdminHotel | null; onClose: () => void; onSaved: (h: AdminHotel) => void }>) {
  const [name, setName] = useState(hotel?.name ?? '');
  const [address, setAddress] = useState(hotel?.address ?? '');
  const [zone, setZone] = useState(hotel?.zone ?? 'Centro');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSaving(true);
    try {
      const input = { name, address, zone };
      const saved = hotel ? await adminApi.hotels.update(hotel.id, input) : await adminApi.hotels.create(input);
      toast(hotel ? 'Hotel actualizado' : 'Hotel agregado', {
        detail: 'Ya aparece así en el selector de la web y del portal (puede tardar hasta 1 minuto en verse en pantallas abiertas).',
      });
      onSaved(saved);
    } catch (err) {
      setError(err instanceof AdminApiError ? err.message : 'No se pudo guardar el hotel.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-ink/85 backdrop-blur-sm animate-modal-backdrop">
      <BackClose onClose={onClose} />
      <div className="min-h-full flex items-start justify-center p-4 py-8">
        <div className="relative w-full max-w-md rounded-2xl bg-ink-soft border border-gold/20 p-7 animate-modal-panel">
          <button type="button" onClick={onClose} aria-label="Cerrar"
            className="absolute right-4 top-4 flex h-9 w-9 items-center justify-center rounded-xl border border-cream/15 bg-ink/60 text-cream/70 hover:text-cream active:scale-95 transition">
            <X className="h-4 w-4" strokeWidth={2} aria-hidden />
          </button>
          <p className="text-xs uppercase tracking-[0.3em] text-gold-soft">Hoteles de retiro</p>
          <h2 className="mt-2 mb-5 font-display text-2xl text-cream">{hotel ? 'Editar hotel' : 'Agregar hotel'}</h2>
          <form onSubmit={submit} className="space-y-4">
            <label className="block">
              <span className="block text-[13px] sm:text-sm font-medium text-cream/80 mb-1">Nombre</span>
              <input type="text" required maxLength={120} value={name} onChange={(e) => setName(e.target.value)} className="input" autoFocus />
            </label>
            <label className="block">
              <span className="block text-[13px] sm:text-sm font-medium text-cream/80 mb-1">Dirección</span>
              <input type="text" required maxLength={160} value={address} onChange={(e) => setAddress(e.target.value)} className="input" />
            </label>
            <label className="block">
              <span className="block text-[13px] sm:text-sm font-medium text-cream/80 mb-1">Zona</span>
              <SimpleSelect value={zone} onChange={setZone} options={ZONE_OPTIONS} />
            </label>
            <p className="text-xs text-cream/40">
              La zona agrupa los hoteles en el selector. El traslado se cobra con la tarifa de Palermo solo para los hoteles de esa zona; el resto usa la tarifa general.
            </p>
            {hotel && (
              <p className="text-xs text-cream/40">
                Si cambiás el nombre o la dirección, las reservas que ya lo tenían guardado con el texto anterior conservan lo que dicen, pero su zona deja de reconocerse.
              </p>
            )}
            {error && <p role="alert" className="text-sm text-bordeaux-light">{error}</p>}
            <div className="flex gap-3 pt-1">
              <button type="button" onClick={onClose} className="btn-ghost flex-1">Cancelar</button>
              <button type="submit" disabled={saving} className="btn-primary flex-1">{saving ? 'Guardando…' : 'Guardar'}</button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}

export default function HotelsList() {
  const { me } = useAdminAuth();
  const canEdit = me?.admin.role !== 'operator';
  const [hotels, setHotels] = useState<AdminHotel[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [zone, setZone] = useState<string>('');
  const [status, setStatus] = useState<'active' | 'inactive' | 'all'>('active');
  const [editing, setEditing] = useState<AdminHotel | 'new' | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);

  useEffect(() => {
    adminApi.hotels.list().then(setHotels).catch((err) => setError(err instanceof AdminApiError ? err.message : 'No se pudieron cargar los hoteles.'));
  }, []);

  const upsert = (h: AdminHotel) => {
    setHotels((prev) => {
      const rest = (prev ?? []).filter((x) => x.id !== h.id);
      return [...rest, h].sort((a, b) => a.name.localeCompare(b.name, 'es', { sensitivity: 'base' }));
    });
    setEditing(null);
  };

  const filtered = useMemo(() => {
    const q = norm(query.trim());
    return (hotels ?? []).filter((h) => {
      if (status === 'active' && !h.active) return false;
      if (status === 'inactive' && h.active) return false;
      if (zone && h.zone !== zone) return false;
      return !q || norm(h.name).includes(q) || norm(h.address).includes(q);
    });
  }, [hotels, query, zone, status]);

  const toggle = async (h: AdminHotel) => {
    setBusyId(h.id);
    setError(null);
    try {
      const updated = await adminApi.hotels.setActive(h.id, !h.active);
      setHotels((prev) => prev?.map((x) => (x.id === h.id ? updated : x)) ?? prev);
      toast(updated.active ? 'Hotel activado' : 'Hotel desactivado', {
        detail: updated.active ? 'Vuelve a ofrecerse para reservas nuevas.' : 'Deja de ofrecerse para reservas nuevas; las que ya lo tienen no cambian.',
      });
    } catch (err) {
      setError(err instanceof AdminApiError ? err.message : 'No se pudo cambiar el hotel.');
    } finally {
      setBusyId(null);
    }
  };

  const remove = async (h: AdminHotel) => {
    const ok = await confirmDialog(
      <p>Vas a <strong className="text-cream">eliminar</strong> {h.name} ({h.address}). Se borra de la lista y no se puede deshacer. Si alguna reserva lo tiene guardado, no se elimina: lo desactivás.</p>,
      { title: 'Eliminar hotel', confirmLabel: 'Eliminar', danger: true },
    );
    if (!ok) return;
    setBusyId(h.id);
    setError(null);
    try {
      await adminApi.hotels.remove(h.id);
      setHotels((prev) => prev?.filter((x) => x.id !== h.id) ?? prev);
      toast('Hotel eliminado', { detail: 'Ya no aparece en el selector.' });
    } catch (err) {
      setError(err instanceof AdminApiError ? err.message : 'No se pudo eliminar el hotel.');
    } finally {
      setBusyId(null);
    }
  };

  const count = (z: string) => (hotels ?? []).filter((h) => h.active && h.zone === z).length;

  return (
    <div className="p-4 md:p-8 max-w-5xl">
      <header className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div>
          <p className="text-xs uppercase tracking-[0.3em] text-gold-soft">Panel administrativo</p>
          <h1 className="mt-1 font-display text-[1.65rem] md:text-4xl text-cream">Hoteles</h1>
          <RotatingSubtitle
            lines={[
              'Los puntos de retiro del traslado: lo que elige el pasajero al reservar',
              'Agregá, editá o desactivá hoteles: el cambio se ve en la web en menos de 1 minuto',
              'Palermo tiene tarifa de traslado propia; el resto de las zonas usa la general',
              'Un hotel con reservas no se elimina: se desactiva y esas reservas no cambian',
            ]}
          />
        </div>
        {canEdit && (
          <button type="button" onClick={() => setEditing('new')} className="btn-primary">
            <Plus className="h-4 w-4" strokeWidth={2.3} aria-hidden /> Agregar hotel
          </button>
        )}
      </header>

      {error && <div role="alert" className="rounded-xl border border-bordeaux-light/40 bg-bordeaux-deep/20 p-3 text-sm text-cream/90 mb-4">{error}</div>}

      <div className="mb-4 grid gap-3 sm:grid-cols-[1fr_auto_auto]">
        <label className="relative block">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-cream/40" aria-hidden />
          <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Buscar por nombre o dirección" className="input !pl-9" />
        </label>
        <SimpleSelect className="sm:w-52" ariaLabel="Zona" value={zone} onChange={setZone}
          options={[{ value: '', label: 'Todas las zonas' }, ...HOTEL_ZONES.map((z) => ({ value: z as string, label: `${z} (${count(z)})` }))]} />
        <SimpleSelect className="sm:w-40" ariaLabel="Estado" value={status} onChange={(v) => setStatus(v as typeof status)}
          options={[{ value: 'active', label: 'Activos' }, { value: 'inactive', label: 'Desactivados' }, { value: 'all', label: 'Todos' }]} />
      </div>

      {!hotels && !error && <div className="space-y-3">{['a', 'b', 'c'].map((k) => <div key={k} className="h-14 rounded-2xl bg-ink-soft/60 animate-pulse" />)}</div>}

      {hotels && (
        <>
          <p className="mb-2 text-xs text-cream/45">{filtered.length} {filtered.length === 1 ? 'hotel' : 'hoteles'}</p>
          {filtered.length === 0 ? (
            <p className="rounded-2xl border border-gold/15 bg-ink-soft/30 px-4 py-10 text-center text-sm text-cream/50">No hay hoteles con ese filtro.</p>
          ) : (
            <div className="space-y-2">
              {filtered.map((h) => (
                <div key={h.id} className="rounded-2xl border border-gold/15 bg-ink-soft/40 px-4 py-3 shadow-md shadow-black/20">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                    <div className="min-w-0 flex-1 basis-56">
                      <p className="text-cream text-sm font-medium break-words">{h.name}</p>
                      <p className="text-xs text-cream/50 break-words">{h.address}</p>
                    </div>
                    <span className="rounded-full border border-gold/25 bg-gold/10 px-2.5 py-0.5 text-[11px] text-gold-soft whitespace-nowrap">{h.zone}</span>
                    <ActiveBadge active={h.active} />
                    {canEdit && (
                      <div className="ml-auto flex items-center gap-2 shrink-0">
                        <button type="button" disabled={busyId === h.id} onClick={() => setEditing(h)} className="btn-ghost !px-2.5 !py-1 text-xs">Editar</button>
                        <button type="button" disabled={busyId === h.id} onClick={() => toggle(h)} className="btn-ghost !px-2.5 !py-1 text-xs whitespace-nowrap">{h.active ? 'Desactivar' : 'Activar'}</button>
                        <button type="button" disabled={busyId === h.id} onClick={() => remove(h)} className="btn-danger !px-2.5 !py-1 text-xs">Eliminar</button>
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </>
      )}

      {editing && <HotelModal hotel={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={upsert} />}
    </div>
  );
}
