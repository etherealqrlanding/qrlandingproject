import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { sellerApi, SellerApiError, type SellerNotification } from '../../lib/sellerApi';
import { useSellerAuth } from '../../hooks/useSellerAuth';
import { useSupportWhatsapp } from '../../lib/useSupportWhatsapp';
import IconBox from '../../components/ui/IconBox';
import { ArrowRight, Banknote, Bell, CircleX, Coins, HandCoins, Hourglass, MessageCircle, PencilLine, Trophy, X, type LucideIcon } from 'lucide-react';
import PushToggle from '../../components/PushToggle';

const TYPE_CONFIG: Record<string, { Icon: LucideIcon; tone: 'gold' | 'emerald' | 'red' | 'neutral'; accent: string }> = {
  order_paid:           { Icon: Trophy, tone: 'gold', accent: 'border-gold/30 bg-gold/5' },
  commission_paid:      { Icon: Coins, tone: 'emerald', accent: 'border-emerald-400/30 bg-emerald-400/5' },
  cash_booking_pending: { Icon: Banknote, tone: 'gold', accent: 'border-amber-400/30 bg-amber-400/5' },
  net_settled:          { Icon: HandCoins, tone: 'emerald', accent: 'border-emerald-400/30 bg-emerald-400/5' },
  order_expired:        { Icon: Hourglass, tone: 'neutral', accent: 'border-cream/15 bg-cream/[0.03]' },
  order_expiring:       { Icon: Hourglass, tone: 'gold', accent: 'border-amber-400/30 bg-amber-400/5' },
  addon_closed:         { Icon: CircleX, tone: 'neutral', accent: 'border-cream/15 bg-cream/[0.03]' },
  order_changed_by_admin: { Icon: PencilLine, tone: 'gold', accent: 'border-gold/25 bg-gold/5' },
};
const DEFAULT_CONFIG = { Icon: Bell, tone: 'gold' as const, accent: 'border-gold/15 bg-ink-soft/40' };

// Notificaciones "en lote" (varias órdenes a la vez) no tienen una única orden a la
// que ir -- para esas mandamos a otra pantalla en vez de a una orden puntual. El
// resto de los tipos ya trae order_public_id en su metadata. Ojo: commission_paid
// (incentivo por Mercado Pago que te liquidamos) y net_settled (neto en efectivo que
// VOS nos rendiste) son cosas distintas -- la primera va a Liquidaciones, la segunda
// a Archivo con el filtro "Rendidas", porque Liquidaciones nunca mostró rendiciones
// de efectivo (solo trackea comisión de MP).
const BULK_CTA: Record<string, { to: string; label: string }> = {
  commission_paid: { to: '/seller/liquidaciones', label: 'Ver liquidaciones' },
  net_settled: { to: '/seller/archivo?status=settled', label: 'Ver rendidas' },
};

function fmtDate(iso: string) {
  return new Date(iso).toLocaleDateString('es-AR', {
    day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
  });
}

export default function SellerNotifications() {
  const { refresh } = useSellerAuth();
  const [notifications, setNotifications] = useState<SellerNotification[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const supportWhatsapp = useSupportWhatsapp();

  useEffect(() => {
    sellerApi.notifications.list()
      .then((data) => {
        setNotifications(data);
        // Marcar como leídas en background y refrescar el contador del sidebar
        sellerApi.notifications.markAllRead()
          .then(() => refresh())
          .catch(() => {});
      })
      .catch((err) => setError((err as SellerApiError).message))
      .finally(() => setLoading(false));
  }, [refresh]);

  function handleDelete(id: number) {
    // Remoción optimista: saca la notificación antes de esperar la respuesta
    setNotifications((prev) => prev.filter((n) => n.id !== id));
    sellerApi.notifications.delete(id).catch(() => {
      // Si falla, volvemos a cargar la lista
      sellerApi.notifications.list().then(setNotifications).catch(() => {});
    });
  }

  const unread = notifications.filter((n) => !n.read_at).length;

  return (
    <div className="p-4 md:p-8 max-w-3xl">
      <header className="mb-5 md:mb-8">
        <p className="text-xs uppercase tracking-[0.3em] text-gold-soft">Portal de Recomendadores</p>
        <h1 className="mt-1 font-display text-[1.65rem] md:text-4xl text-cream">Notificaciones</h1>
        {!loading && unread > 0 && (
          <p className="mt-0.5 text-xs md:text-sm text-gold-soft">
            {unread} {unread !== 1 ? 'notificaciones' : 'notificación'} sin leer
          </p>
        )}
      </header>

      <PushToggle api={sellerApi.push} audience="seller" />

      {error && (
        <div role="alert" className="rounded-xl border border-bordeaux-light/40 bg-bordeaux-deep/20 p-3 text-sm text-cream/90 mb-6">
          {error}
        </div>
      )}

      {loading ? (
        <div className="space-y-3">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-24 rounded-2xl bg-ink-soft/60 animate-pulse" />
          ))}
        </div>
      ) : notifications.length === 0 ? (
        <div className="flex flex-col items-center rounded-2xl border border-gold/15 bg-ink-soft/30 p-8 md:p-12 text-center">
          <IconBox icon={Bell} className="mb-3" />
          <p className="text-cream/60 text-sm">Todavía no tenés notificaciones.</p>
          <p className="text-cream/40 text-xs mt-1">Acá vas a ver avisos de ventas, liquidaciones y más.</p>
        </div>
      ) : (
        <div className="space-y-3">
          {notifications.map((n) => {
            const cfg = TYPE_CONFIG[n.type] ?? DEFAULT_CONFIG;
            const isUnread = !n.read_at;
            return (
              <div
                key={n.id}
                className={`rounded-2xl border p-4 md:p-5 transition shadow-md shadow-black/15 ${cfg.accent} ${isUnread ? 'ring-1 ring-gold/25' : 'opacity-80'}`}
              >
                <div className="flex items-start gap-3">
                  <IconBox icon={cfg.Icon} tone={cfg.tone} />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 mb-1">
                      <p className="text-cream font-medium text-sm">{n.title}</p>
                      {isUnread && (
                        <span className="h-1.5 w-1.5 rounded-full bg-gold shrink-0" aria-label="No leída" />
                      )}
                    </div>
                    <p className="text-cream/70 text-sm leading-relaxed">{n.body}</p>
                    <div className="mt-3 flex items-center gap-3">
                      <p className="text-xs text-cream/35">{fmtDate(n.created_at)}</p>
                      {typeof n.metadata.order_public_id === 'string' && (
                        <Link
                          to={`/seller/ventas?highlight=${encodeURIComponent(n.metadata.order_public_id)}`}
                          className="btn-ghost ml-auto !px-3 !py-1.5 text-xs"
                        >
                          Ver venta <ArrowRight className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
                        </Link>
                      )}
                      {BULK_CTA[n.type] && (
                        <Link
                          to={BULK_CTA[n.type].to}
                          className="btn-ghost ml-auto !px-3 !py-1.5 text-xs"
                        >
                          {BULK_CTA[n.type].label} <ArrowRight className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
                        </Link>
                      )}
                    </div>
                  </div>
                  <button
                    onClick={() => handleDelete(n.id)}
                    aria-label="Eliminar notificación"
                    className="ml-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-transparent text-cream/35 hover:border-cream/15 hover:text-cream/80 active:scale-95 transition"
                  >
                    <X className="h-4 w-4" strokeWidth={2} aria-hidden />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Recordatorio de contacto */}
      <div className="mt-6 md:mt-10 rounded-2xl border border-gold/15 bg-ink-soft/20 p-4 md:p-5 flex gap-3 md:gap-4 items-start">
        <IconBox icon={MessageCircle} />
        <div>
          <p className="text-sm text-cream/80 font-medium mb-1">¿Tenés alguna duda?</p>
          <p className="text-sm text-cream/60 leading-relaxed">
            Ante cualquier consulta sobre tus ventas, incentivos por recomendación o liquidaciones, escribinos.
            Te respondemos a la brevedad.
          </p>
          <a
            href={`https://wa.me/${supportWhatsapp}`}
            target="_blank"
            rel="noreferrer"
            className="btn-ghost mt-3"
          >
            Contactar por WhatsApp <ArrowRight className="h-4 w-4" strokeWidth={2} aria-hidden />
          </a>
        </div>
      </div>
    </div>
  );
}
