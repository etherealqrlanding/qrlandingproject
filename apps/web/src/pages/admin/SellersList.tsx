import RotatingSubtitle from '../../components/ui/RotatingSubtitle';
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { adminApi, type AdminSeller } from '../../lib/adminApi';
import Checkbox from '../../components/Checkbox';
import { useReturnHighlight } from '../../hooks/useReturnHighlight';
import { sellerKindLabel } from '../../lib/sellerKinds';
import WhatsAppButton from '../../components/admin/WhatsAppButton';
import SellerKindIcon from '../../components/ui/SellerKindIcon';
import IconBox from '../../components/ui/IconBox';
import IconInput from '../../components/form/IconInput';
import { ChevronRight, Plus, Search, Users } from 'lucide-react';
import ActiveBadge from '../../components/ui/ActiveBadge';
import PresenceDot from '../../components/admin/PresenceDot';

const LAST_VIEWED_KEY = 'lastViewedSellerId';

const SKELETON_KEYS = ['sk-a', 'sk-b', 'sk-c'];

// ── Mobile card ───────────────────────────────────────────────────────────────
function SellerCard({
  s, baseCommission, highlighted, cardRef, onNavigate,
}: Readonly<{ s: AdminSeller; baseCommission: number; highlighted?: boolean; cardRef?: (node: HTMLElement | null) => void; onNavigate: () => void }>) {
  const pending = s.commission_pending_payment_ars ?? 0;
  return (
    <div
      ref={cardRef}
      className={`rounded-2xl border transition duration-500 overflow-hidden shadow-md shadow-black/20 ${
        highlighted ? 'border-gold bg-gold/10 shadow-[inset_0_0_0_1.5px_rgba(200,168,90,0.55)]' : 'border-gold/15 bg-ink-soft/40 hover:bg-ink-soft/60'
      }`}
    >
      <div className="px-4 pt-3 pb-2 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 flex-wrap">
            <Link to={`/admin/sellers/${s.id}`} onClick={onNavigate} className="text-cream hover:text-gold font-medium text-sm">
              {s.name}
            </Link>
            {s.is_house && (
              <span className="text-[10px] px-1.5 py-0.5 rounded-full border border-gold/40 text-gold bg-gold/10 shrink-0">
                Cuenta propia
              </span>
            )}
          </div>
          <p className="text-xs text-cream/40 truncate mt-0.5">{s.contact_email ?? '—'}</p>
          <PresenceDot online={s.online} lastSeenAt={s.last_seen_at} className="text-[11px] mt-1" />
        </div>
        <ActiveBadge active={s.is_active} />
      </div>

      <div className="px-4 pb-3 space-y-1.5">
        <div className="flex items-center gap-3 text-[10px] text-cream/50 flex-wrap">
          <span className="font-mono text-gold-soft">{s.alias}</span>
          {s.kind && (
            <>
              <span>·</span>
              <span className="inline-flex items-center gap-1"><SellerKindIcon kind={s.kind} className="h-3 w-3" /> {sellerKindLabel(s.kind)}</span>
            </>
          )}
          <span>·</span>
          <span>Base {baseCommission.toFixed(1)}%</span>
          {s.orders_paid != null && (
            <>
              <span>·</span>
              <span>{s.orders_paid} ventas</span>
            </>
          )}
        </div>

        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 text-[10px] text-cream/50 flex-wrap">
            {(s.revenue_paid_ars ?? 0) > 0 && (
              <span>Rev. <span className="text-cream/70">ARS {(s.revenue_paid_ars ?? 0).toLocaleString('es-AR')}</span></span>
            )}
            <span>
              Pendiente:{' '}
              <span className={pending > 0 ? 'text-gold font-mono' : 'text-cream/30'}>
                {pending > 0 ? `ARS ${pending.toLocaleString('es-AR')}` : '—'}
              </span>
            </span>
          </div>
          <div className="flex items-center gap-2">
            {s.contact_phone && <WhatsAppButton phone={s.contact_phone} name={s.name.split(' ')[0]} />}
            <Link to={`/admin/sellers/${s.id}`} onClick={onNavigate} className="btn-ghost !px-3 !py-1 text-xs shrink-0">
              Gestionar <ChevronRight className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function SellersList() {
  const [sellers, setSellers] = useState<AdminSeller[] | null>(null);
  const [filter, setFilter] = useState('');
  const [showInactive, setShowInactive] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [kindBaseCommissions, setKindBaseCommissions] = useState<Record<string, number> | null>(null);
  const { isHighlighted, highlightedRef, markVisited } = useReturnHighlight(
    LAST_VIEWED_KEY, sellers, (s: AdminSeller) => s.id,
  );

  useEffect(() => {
    adminApi.sellers.list()
      .then(setSellers)
      .catch((err) => setError((err as Error).message));
    adminApi.settings.getSellerKindCommission().then(setKindBaseCommissions).catch(() => {});
  }, []);

  // Comisión base del perfil de este vendedor -- ya no un número manual propio, ver
  // Configuración → Comisión base por perfil. Solo informativa en este listado: la
  // comisión real de una venta puntual depende también del producto.
  const baseCommissionFor = (kind: string | null) => kindBaseCommissions?.[kind ?? 'sin_especificar'] ?? 10;

  const filtered = useMemo(() => {
    if (!sellers) return null;
    return sellers.filter((s) => {
      if (!showInactive && !s.is_active) return false;
      if (!filter.trim()) return true;
      const q = filter.toLowerCase();
      return s.name.toLowerCase().includes(q)
        || s.code.toLowerCase().includes(q)
        || s.alias.toLowerCase().includes(q)
        || (s.contact_email ?? '').toLowerCase().includes(q);
    });
  }, [sellers, filter, showInactive]);

  let mainContent: React.ReactNode;
  if (!filtered && !error) {
    mainContent = (
      <div className="space-y-3">
        {SKELETON_KEYS.map((k) => (
          <div key={k} className="h-[72px] rounded-2xl bg-ink-soft/60 animate-pulse" />
        ))}
      </div>
    );
  } else if (filtered?.length === 0) {
    mainContent = (
      <div className="flex flex-col items-center gap-3 rounded-2xl border border-gold/15 bg-ink-soft/30 p-8 text-center text-sm text-cream/55">
        <IconBox icon={Users} />
        {sellers?.length === 0 ? 'No hay recomendadores aún. Creá el primero.' : 'No hay resultados.'}
      </div>
    );
  } else if (filtered && filtered.length > 0) {
    mainContent = (
      <>
        {/* ── Mobile: cards ── */}
        <div className="xl:hidden space-y-3">
          {filtered.map((s) => (
            <SellerCard
              key={s.id}
              s={s}
              baseCommission={baseCommissionFor(s.kind)}
              highlighted={isHighlighted(s.id)}
              cardRef={isHighlighted(s.id) ? highlightedRef : undefined}
              onNavigate={() => markVisited(s.id)}
            />
          ))}
        </div>

        {/* ── Desktop: tabla ── */}
        <div className="hidden xl:block rounded-2xl border border-gold/15 overflow-hidden bg-ink-soft/20 shadow-lg shadow-black/20">
          <table className="w-full text-sm">
            <thead className="bg-ink-soft/60 text-cream/60 text-[11px] font-medium uppercase tracking-wider whitespace-nowrap border-b border-gold/15">
              <tr>
                <th className="text-left py-2.5 px-3">Recomendador</th>
                <th className="text-left py-2.5 px-3">Alias</th>
                <th className="text-right py-2.5 px-3">Base %</th>
                <th className="text-right py-2.5 px-3">Ventas</th>
                <th className="text-left py-2.5 px-3">Perfil</th>
                <th className="text-right py-2.5 px-3">Pendiente</th>
                <th className="text-center py-2.5 px-3">Estado</th>
                <th className="text-right py-2.5 px-3" />
              </tr>
            </thead>
            <tbody>
              {filtered.map((s) => (
                <tr
                  key={s.id}
                  ref={isHighlighted(s.id) ? highlightedRef : undefined}
                  className={`border-t transition duration-500 ${
                    isHighlighted(s.id)
                      ? 'bg-gold/10 shadow-[inset_0_0_0_1.5px_rgba(200,168,90,0.55)]'
                      : 'border-gold/5 hover:bg-gold/5 hover:shadow-[inset_0_0_0_1px_rgba(200,168,90,0.35)]'
                  }`}
                >
                  <td className="py-2.5 px-3">
                    <div className="flex items-center gap-1.5">
                      <Link to={`/admin/sellers/${s.id}`} onClick={() => markVisited(s.id)} className="text-cream hover:text-gold text-xs font-medium">{s.name}</Link>
                      {s.is_house && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded-full border border-gold/40 text-gold bg-gold/10 shrink-0">
                          Cuenta propia
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-cream/40 truncate max-w-[180px]">{s.contact_email ?? '—'}</p>
                    <PresenceDot online={s.online} lastSeenAt={s.last_seen_at} className="text-[11px] mt-0.5" />
                  </td>
                  <td className="py-2.5 px-3 font-mono text-xs text-gold-soft whitespace-nowrap">{s.alias}</td>
                  <td className="py-2.5 px-3 text-right text-cream/80 tabular-nums text-xs whitespace-nowrap">{baseCommissionFor(s.kind).toFixed(1)}%</td>
                  <td className="py-2.5 px-3 text-right text-cream/70 tabular-nums text-xs">{s.orders_paid ?? 0}</td>
                  <td className="py-2.5 px-3 text-left text-xs whitespace-nowrap">
                    {s.kind
                      ? <span className="inline-flex items-center gap-1.5 text-cream/80"><SellerKindIcon kind={s.kind} /> {sellerKindLabel(s.kind)}</span>
                      : <span className="text-cream/30">Sin especificar</span>}
                  </td>
                  <td className="py-2.5 px-3 text-right text-gold tabular-nums text-xs whitespace-nowrap">
                    {(s.commission_pending_payment_ars ?? 0) > 0
                      ? `ARS ${(s.commission_pending_payment_ars ?? 0).toLocaleString('es-AR')}`
                      : <span className="text-cream/40">—</span>}
                  </td>
                  <td className="py-2.5 px-3 text-center">
                    <ActiveBadge active={s.is_active} />
                  </td>
                  <td className="py-2.5 px-3 text-right">
                    <div className="flex items-center justify-end gap-2">
                      {s.contact_phone && <WhatsAppButton phone={s.contact_phone} name={s.name.split(' ')[0]} />}
                      <Link to={`/admin/sellers/${s.id}`} onClick={() => markVisited(s.id)} className="btn-ghost !px-3 !py-1 text-xs whitespace-nowrap">Gestionar <ChevronRight className="h-3.5 w-3.5" strokeWidth={2} aria-hidden /></Link>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <p className="mt-3 text-xs text-cream/30 text-right">
          {filtered.length} recomendador{filtered.length === 1 ? '' : 'es'}
        </p>
      </>
    );
  }

  return (
    <div className="p-4 md:p-8 max-w-7xl">
      <header className="flex flex-wrap items-center justify-between gap-3 mb-4 md:mb-8">
        <div>
          <p className="text-xs uppercase tracking-[0.3em] text-gold-soft">Incentivos</p>
          <h1 className="mt-1 font-display text-[1.65rem] md:text-4xl text-cream">Recomendadores</h1>
          <RotatingSubtitle
            lines={[
              "Las personas y negocios que recomiendan Tango QR",
              "El QR lleva el código, que nunca cambia: un flyer impreso no se reimprime",
              "Un recomendador con ventas no se puede borrar: se desactiva",
              "En la ficha, la pestaña Órdenes muestra todas sus ventas, también las archivadas",
              "El punto verde «En línea» indica que tiene el portal abierto ahora",
            ]}
          />
        </div>
        <Link to="/admin/sellers/new" className="btn-primary"><Plus className="h-4 w-4" strokeWidth={2.3} aria-hidden /> Nuevo</Link>
      </header>

      <div className="flex flex-wrap gap-3 items-center mb-4">
        <div className="w-full max-w-sm">
          <IconInput
            icon={Search}
            type="search" placeholder="Buscar por nombre, código o email..."
            value={filter} onChange={(e) => setFilter(e.target.value)}
          />
        </div>
        <label className="flex items-center gap-2 text-sm text-cream/70">
          <Checkbox checked={showInactive} onChange={setShowInactive} />
          {'Mostrar inactivos'}
        </label>
      </div>

      {error && (
        <div role="alert" className="rounded-xl border border-bordeaux-light/40 bg-bordeaux-deep/20 p-3 text-sm text-cream/90 mb-4">{error}</div>
      )}

      {mainContent}
    </div>
  );
}
