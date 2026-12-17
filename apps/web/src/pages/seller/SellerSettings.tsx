import RotatingSubtitle from '../../components/ui/RotatingSubtitle';
import { hoyBuenosAires } from '../../lib/fechas';
import SimpleSelect from '../../components/SimpleSelect';
import { useEffect, useMemo, useState } from 'react';
import { api } from '../../lib/api';
import { fmtArs } from '../../lib/useExchangeRate';
import { useSellerSettings, windowLabel as windowLabelShort } from '../../lib/useSellerSettings';
import AvailabilityCalendar from '../../components/AvailabilityCalendar';
import type { ProductSummary, ProductDetail } from '../../types/api';
import SellerBrandingSection from '../../components/seller/SellerBrandingSection';
import IconBox from '../../components/ui/IconBox';
import { Archive, CalendarDays, CircleDollarSign, CircleX, Clock3, PencilLine, type LucideIcon } from 'lucide-react';

function windowLabel(hours: number | null): string {
  return hours == null ? windowLabelShort(hours) : `${windowLabelShort(hours)} antes del servicio`;
}

function InfoCard({ label, value, hint, icon }: { label: string; value: string; hint: string; icon: LucideIcon }) {
  return (
    <div className="rounded-2xl border border-gold/15 bg-ink-soft/40 p-4 md:p-5 shadow-md shadow-black/15">
      <div className="flex items-start gap-3">
        <IconBox icon={icon} size="sm" />
        <div className="min-w-0">
          <p className="text-[11px] font-medium uppercase tracking-widest text-gold-soft mb-1">{label}</p>
          <p className="text-cream text-xl font-display mb-1">{value}</p>
          <p className="text-cream/55 text-xs leading-relaxed">{hint}</p>
        </div>
      </div>
    </div>
  );
}

export default function SellerSettings() {
  const { data: settings, error } = useSellerSettings();
  const loading = !settings && !error;

  // ── Cupo por fecha: casa → opción → calendario ──
  const [products, setProducts] = useState<ProductSummary[]>([]);
  const [productSlug, setProductSlug] = useState<string>('');
  const [productDetail, setProductDetail] = useState<ProductDetail | null>(null);
  const [optionId, setOptionId] = useState<number | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const today = useMemo(() => hoyBuenosAires(), []);
  const [viewDate, setViewDate] = useState(today);

  useEffect(() => {
    api.products.list().then((list) => {
      setProducts(list);
      if (list[0]) setProductSlug(list[0].slug);
    }).catch(() => {});
  }, []);

  useEffect(() => {
    if (!productSlug) return;
    setLoadingDetail(true);
    setOptionId(null);
    api.products.bySlug(productSlug)
      .then((detail) => {
        setProductDetail(detail);
        setOptionId(detail.options[0]?.id ?? null);
      })
      .catch(() => setProductDetail(null))
      .finally(() => setLoadingDetail(false));
  }, [productSlug]);

  return (
    <div className="p-4 md:p-8 max-w-4xl space-y-7 md:space-y-10">
      <header>
        <h1 className="font-display text-[1.65rem] md:text-4xl text-cream">Configuración</h1>
                <RotatingSubtitle
          lines={[
            "Valores definidos por el equipo que afectan tus reservas — siempre actualizados.",
            "Acá ves el dólar del día, las ventanas de modificación y el horario límite",
            "Pasada la anticipación mínima ya no se puede modificar ni cancelar una reserva",
          ]}
        />
      </header>

      {loading && (
        <div className="grid sm:grid-cols-2 gap-3">
          {['a', 'b', 'c', 'd', 'e'].map((k) => (
            <div key={k} className="h-28 rounded-2xl bg-ink-soft/40 animate-pulse" />
          ))}
        </div>
      )}

      {!loading && error && <p role="alert" className="text-sm text-bordeaux-light">{error}</p>}

      {!loading && settings && (
        <section className="grid sm:grid-cols-2 gap-3">
          <InfoCard
            icon={CircleDollarSign}
            label="Tipo de cambio"
            value={settings.exchange_rate != null ? `${fmtArs(settings.exchange_rate)} / USD` : 'No configurado'}
            hint={
              settings.exchange_rate_mode === 'auto'
                ? 'Se actualiza automáticamente. Es el que se usa para cobrar y calcular tu incentivo por recomendación.'
                : 'Fijado manualmente por el equipo. Es el que se usa para cobrar y calcular tu incentivo por recomendación.'
            }
          />
          <InfoCard
            icon={PencilLine}
            label="Anticipación mínima para modificar"
            value={windowLabel(settings.modify_window_hours)}
            hint="Si falta menos que esto para el servicio, no vas a poder modificar pasajeros ni traslado de una reserva."
          />
          <InfoCard
            icon={CircleX}
            label="Anticipación mínima para cancelar"
            value={windowLabel(settings.cancel_window_hours)}
            hint="Si falta menos que esto para el servicio, no vas a poder cancelar la reserva desde el portal."
          />
          <InfoCard
            icon={Archive}
            label="Archivado automático"
            value={settings.auto_archive_enabled ? `Activo — ${settings.archive_retention_days} días` : 'Inactivo'}
            hint={
              settings.auto_archive_enabled
                ? 'Las reservas canceladas, reintegradas, vencidas o fallidas pasan solas al Archivo después de este plazo.'
                : 'El equipo desactivó el archivado automático — las reservas solo se archivan a mano.'
            }
          />
          <InfoCard
            icon={Clock3}
            label="Horario límite de reservas"
            value={settings.same_day_booking_cutoff ?? 'Sin límite'}
            hint={
              settings.same_day_booking_cutoff
                ? 'Después de esta hora (Buenos Aires) ya no se pueden cargar reservas para el mismo día.'
                : 'No hay horario límite configurado para reservas del mismo día.'
            }
          />
        </section>
      )}

      {/* ── Personalizar mi página (solo socios habilitados) ── */}
      <SellerBrandingSection />

      {/* ── Cupo por fecha ── */}
      <section>
        <h2 className="flex items-center gap-2 text-[11px] md:text-xs font-medium uppercase tracking-widest text-gold-soft mb-1"><CalendarDays className="h-3.5 w-3.5" strokeWidth={2} aria-hidden /> Cupo por fecha</h2>
        <p className="text-cream/50 text-xs mb-5">Elegí una casa y una experiencia para ver qué días tienen pocos lugares o están completos.</p>

        <div className="flex flex-col sm:flex-row gap-3 mb-4">
          <SimpleSelect className="flex-1" value={productSlug} onChange={setProductSlug} options={products.map((p) => ({ value: p.slug, label: p.name }))} />
          <SimpleSelect className="flex-1" value={optionId != null ? String(optionId) : ''} onChange={(v) => setOptionId(Number(v))} disabled={!productDetail || productDetail.options.length === 0} options={(productDetail?.options ?? []).map((o) => ({ value: String(o.id), label: o.name_es }))} />
        </div>

        {loadingDetail && <div className="h-72 rounded-2xl bg-ink-soft/40 animate-pulse" />}

        {!loadingDetail && optionId != null && (
          <div className="max-w-sm">
            <AvailabilityCalendar
              optionId={optionId}
              value={viewDate}
              currentDate={today}
              onChange={setViewDate}
            />
          </div>
        )}

        {!loadingDetail && optionId == null && (
          <div className="rounded-2xl border border-gold/15 bg-ink-soft/20 p-6 text-center text-cream/50 text-sm">
            Esta casa todavía no tiene experiencias cargadas.
          </div>
        )}
      </section>
    </div>
  );
}
