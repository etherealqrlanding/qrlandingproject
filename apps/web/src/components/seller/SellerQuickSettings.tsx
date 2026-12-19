import { Link } from 'react-router-dom';
import { useSellerSettings, windowLabel } from '../../lib/useSellerSettings';
import { fmtArs } from '../../lib/useExchangeRate';
import { CircleDollarSign, CircleX, Clock3, PencilLine } from 'lucide-react';

// Franja compacta con los datos que el vendedor necesita tener a mano al armar una
// reserva (tipo de cambio, ventanas de modificar/cancelar, horario límite). Va en el
// header de Catálogo y Nueva Reserva, DEBAJO del título (19/12: al lado, en una pantalla de 13" la franja se comía el
// ancho y partía el título en dos renglones); el detalle completo con explicaciones vive en
// /seller/configuracion.
export default function SellerQuickSettings() {
  const { data } = useSellerSettings();

  if (!data) return null;

  const chips = [
    { Icon: CircleDollarSign, label: data.exchange_rate != null ? `${fmtArs(data.exchange_rate)} / USD` : '—' },
    { Icon: Clock3, label: data.same_day_booking_cutoff ? `Reservas hasta las ${data.same_day_booking_cutoff}` : 'Sin horario límite' },
    { Icon: PencilLine, label: `Modificar: ${windowLabel(data.modify_window_hours)}` },
    { Icon: CircleX, label: `Cancelar: ${windowLabel(data.cancel_window_hours)}` },
  ];

  return (
    <Link
      to="/seller/configuracion"
      className="self-start max-w-full flex flex-wrap items-center gap-x-4 gap-y-1.5 rounded-2xl border border-gold/15 bg-ink-soft/40 px-4 py-2.5 shadow-md shadow-black/15 hover:border-gold/35 transition-colors"
      title="Ver configuración completa"
    >
      {chips.map((c) => (
        <span key={c.label} className="flex items-center gap-1.5 text-xs text-cream/70 whitespace-nowrap">
          <c.Icon className="h-3.5 w-3.5 text-gold/80" strokeWidth={1.9} aria-hidden />
          {c.label}
        </span>
      ))}
    </Link>
  );
}
