import { useTranslation } from 'react-i18next';
import { type TransferZone } from '../lib/hotels';
import Collapse from './Collapse';
import HotelPicker from './HotelPicker';
import { usd, formatAmount } from '../lib/formato';

interface Props {
  // Cantidad total de pasajeros (adultos + menores + infantes) — se usa para el
  // copy ("se cotiza para los N pasajeros"). Los infantes también ocupan lugar
  // en el vehículo aunque se facturen aparte.
  totalPax: number;
  hotel: string;
  room: string;
  onHotelChange: (v: string) => void;
  onRoomChange: (v: string) => void;
  pickupWindow?: string | null;
  // Idioma fijo: la web pública pasa el del visitante; los paneles quedan en español.
  lang?: 'es' | 'en' | 'pt';
  // El traslado ya está incluido en el precio del servicio (sin costo extra, sin
  // pregunta): va para todos los pax. Si es false, el traslado tiene costo aparte
  // y el cliente decide con el toggle Sí/No (ver `wanted`) si lo suma o no — todo
  // o nada, nunca una cantidad parcial de pasajeros.
  included?: boolean;
  // Solo relevante cuando included=false.
  wanted?: boolean;
  onWantedChange?: (v: boolean) => void;
  // Precio por pasajero a mostrar junto al toggle (solo cuando included=false).
  // Ya resuelto para la zona del hotel elegido (o la base, si todavía no eligió).
  pricePerPax?: number;
  // Si la casa distingue precio de traslado por zona (Palermo vs. el resto) y cuál
  // le tocó al hotel ya elegido -- para avisar explícitamente que se aplicó la
  // tarifa de Palermo y evitar sorpresas/errores de cobro.
  hasZonePricing?: boolean;
  // Precios por zona (centro = todo menos Palermo). Si una zona vale 0 se dice "incluido" en vez de "USD 0".
  zonePrices?: { centro: number; palermo: number | null };
  zone?: TransferZone;
}

// Texto de la ruta y el precio del traslado opcional. Cuando una zona vale 0 se dice "incluido" (nunca "USD 0") y la zona
// con cargo aparece aparte con su precio: así nadie lee "USD 0" y después se sorprende con el cargo de Palermo.
export function optionalTransferText(
  t: (k: string, o?: Record<string, unknown>) => string,
  pricePerPax: number | undefined,
  zonePrices: { centro: number; palermo: number | null } | undefined,
  hotel: string,
): string {
  const palermo = zonePrices?.palermo ?? null;
  if (zonePrices && palermo != null && !hotel) {
    if (zonePrices.centro === 0 && palermo > 0) return t('transfer_ui.zone_free_centro', { price: formatAmount(palermo) });
    if (palermo === 0 && zonePrices.centro > 0) return t('transfer_ui.zone_free_palermo', { price: formatAmount(zonePrices.centro) });
  }
  if (pricePerPax === 0) return t('transfer_ui.free_route');
  return `${t('transfer_ui.route')}${pricePerPax != null ? ` — ${usd(pricePerPax)}/pax` : ''}.`;
}

export default function TransferSection({
  totalPax, hotel, room, onHotelChange, onRoomChange, pickupWindow, lang = 'es',
  included = false, wanted = false, onWantedChange, pricePerPax, hasZonePricing = false, zonePrices, zone,
}: Props) {
  const { i18n } = useTranslation();
  const t = i18n.getFixedT(lang);
  // Antes, "incluido" no dejaba elegir (forzaba a buscar hotel siempre). Ahora el
  // Sí/No se muestra en los dos casos -- para "incluido" no cambia el precio (ya
  // está pagado), pero el pasajero puede no usarlo si no lo necesita, sin tener
  // que cargar un hotel igual.
  const showDetails = wanted;

  return (
    <div className="rounded-lg border border-gold/15 bg-ink/30 p-4 space-y-3">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <p className="text-sm font-medium text-cream/90">
            {t(included ? (wanted ? 'transfer_ui.included_on' : 'transfer_ui.included_off') : 'transfer_ui.ask')}
          </p>
          <p className="text-xs text-cream/50 mt-0.5">
            {included
              ? t('transfer_ui.included_note')
              : `${optionalTransferText(t, pricePerPax, zonePrices, hotel)} ${t('transfer_ui.priced', { count: totalPax })}`}
          </p>
          <p className={`mt-1 text-[11px] ${wanted ? 'text-emerald-400' : 'text-cream/40'}`}>
            {t(wanted ? (included ? 'transfer_ui.using_included' : 'transfer_ui.added') : 'transfer_ui.none')}
          </p>
          {pickupWindow && (
            <p className="text-xs text-gold-soft mt-1">🚌 {pickupWindow}</p>
          )}
        </div>
        <div className="flex shrink-0 gap-1.5">
          <button
            type="button"
            onClick={() => onWantedChange?.(true)}
            aria-pressed={wanted}
            className={`px-4 py-1.5 rounded-md text-sm font-medium transition ${
              wanted ? 'bg-gold text-ink' : 'bg-ink/40 text-cream/60 border border-gold/20 hover:border-gold/40'
            }`}
          >
            {t('transfer_ui.yes')}
          </button>
          <button
            type="button"
            onClick={() => onWantedChange?.(false)}
            aria-pressed={!wanted}
            className={`px-4 py-1.5 rounded-md text-sm font-medium transition ${
              !wanted ? 'bg-gold text-ink' : 'bg-ink/40 text-cream/60 border border-gold/20 hover:border-gold/40'
            }`}
          >
            {t('transfer_ui.no')}
          </button>
        </div>
      </div>

      {/* Cómo funciona el traslado, siempre a la vista (13/12): antes solo aparecía al decir "Sí", y
          muchos no entendían que pasa por hoteles de una lista y que el resto usa el más cercano. */}
      <div className="rounded-md border border-gold/20 bg-ink/40 px-3 py-2 flex items-start gap-2">
        <span aria-hidden className="shrink-0">ℹ️</span>
        <p className="text-xs text-cream/70">{t('transfer_ui.only_listed')}</p>
      </div>
      {showDetails && (
        <Collapse className="space-y-2">
          <p className="text-xs text-cream/60">
            {t('transfer_ui.search_label')}
          </p>

          {!included && hotel && hasZonePricing && zone === 'palermo' && (
            <div className="rounded-md border border-gold/40 bg-gold/10 px-3 py-2 flex items-start gap-2">
              <span aria-hidden className="shrink-0">📍</span>
              <p className="text-xs text-cream/80">
                {t('transfer_ui.palermo_before')} <strong className="text-gold">Palermo</strong> — {t('transfer_ui.palermo_after', { price: pricePerPax != null ? ` (${usd(pricePerPax)}/pax)` : '' })}
              </p>
            </div>
          )}

          <HotelPicker hotel={hotel} room={room} onHotelChange={onHotelChange} onRoomChange={onRoomChange} lang={lang} hideListedNote />
        </Collapse>
      )}
    </div>
  );
}
