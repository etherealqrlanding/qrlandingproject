import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { adminApi, AdminApiError, type AdminSeller } from '../../lib/adminApi';
import { useTabFromUrl } from '../../lib/useUrlTarget';
import { sellerKindLabel } from '../../lib/sellerKinds';
import SellerDataSection from './sections/SellerDataSection';
import SellerQrSection from './sections/SellerQrSection';
import SellerOrdersSection from './sections/SellerOrdersSection';
import TeamAdminPinSection from './sections/TeamAdminPinSection';
import SellerTeamStatsSection from './sections/SellerTeamStatsSection';
import ConfirmDialog from '../../components/ConfirmDialog';
import Tabs from '../../components/ui/Tabs';
import BackLink from '../../components/ui/BackLink';
import WhatsAppButton from '../../components/admin/WhatsAppButton';
import { QrCode, ReceiptText, UserRound, Users } from 'lucide-react';

type Tab = 'data' | 'qr' | 'orders' | 'team';
type DeleteDialog = 'deactivate' | 'permanent' | 'permanent-force';

export default function SellerForm() {
  const { id } = useParams<{ id: string }>();
  const isNew = !id || id === 'new';
  const navigate = useNavigate();

  const [tab, setTab] = useState<Tab>('data');
  useTabFromUrl<Tab>(['data', 'qr', 'orders', 'team'], setTab);
  const [seller, setSeller] = useState<AdminSeller | null>(null);
  const [loading, setLoading] = useState(!isNew);
  const [error, setError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<DeleteDialog | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [forceCount, setForceCount] = useState(0);
  // Compartido entre el roster de "Su equipo" (TeamAdminPinSection) y las tarjetas de
  // estadísticas (SellerTeamStatsSection) — clickear a alguien en el roster filtra
  // directo las tarjetas de abajo, sin tener que ir a buscarlo de nuevo en el select.
  const [statsSelection, setStatsSelection] = useState<'account' | number>('account');
  const statsRef = useRef<HTMLDivElement>(null);
  const [kindBaseCommissions, setKindBaseCommissions] = useState<Record<string, number> | null>(null);

  useEffect(() => {
    adminApi.settings.getSellerKindCommission().then(setKindBaseCommissions).catch(() => {});
  }, []);

  const handleSelectMemberStats = (memberId: number) => {
    setStatsSelection(memberId);
    statsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  useEffect(() => {
    if (isNew) return;
    setLoading(true);
    adminApi.sellers.get(Number(id))
      .then(setSeller)
      .catch((err) => setError((err as Error).message))
      .finally(() => setLoading(false));
  }, [id, isNew]);

  const handleCreated = (created: AdminSeller) => {
    navigate(`/admin/sellers/${created.id}`, { replace: true });
    setSeller(created);
    setTab('qr');
  };

  const handleUpdated = (updated: AdminSeller) => setSeller(updated);

  const runDeactivate = async () => {
    if (!seller) return;
    setDeleting(true);
    try {
      await adminApi.sellers.delete(seller.id);
      navigate('/admin/sellers');
    } catch (err) {
      setError((err as AdminApiError).message);
      setDialog(null);
    } finally {
      setDeleting(false);
    }
  };

  // Primer intento sin force: si hay ventas, el backend responde 409 y escalamos
  // al diálogo reforzado que avisa que también se borrarán esas ventas.
  const runPermanentDelete = async () => {
    if (!seller) return;
    setDeleting(true);
    try {
      await adminApi.sellers.permanentDelete(seller.id);
      navigate('/admin/sellers');
    } catch (err) {
      const apiErr = err as AdminApiError;
      if (apiErr.status === 409) {
        const count = (apiErr.details as { order_count?: number } | undefined)?.order_count ?? 0;
        setForceCount(count);
        setDialog('permanent-force');
      } else {
        setError(apiErr.message);
        setDialog(null);
      }
    } finally {
      setDeleting(false);
    }
  };

  const runPermanentDeleteForce = async () => {
    if (!seller) return;
    setDeleting(true);
    try {
      await adminApi.sellers.permanentDelete(seller.id, { force: true });
      navigate('/admin/sellers');
    } catch (err) {
      setError((err as AdminApiError).message);
      setDialog(null);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="p-4 md:p-8 max-w-5xl">
      <BackLink to="/admin/sellers">Volver al listado</BackLink>

      <header className="mt-3 mb-4 md:mb-6">
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div className="flex items-center gap-3 flex-wrap">
            <h1 className="font-display text-3xl md:text-4xl text-cream">
              {isNew ? 'Nuevo recomendador' : seller?.name ?? 'Cargando...'}
            </h1>
            {seller?.is_house && (
              <span className="text-xs font-medium px-2.5 py-1 rounded-full border border-gold/40 text-gold bg-gold/10">
                Cuenta propia
              </span>
            )}
          </div>
          {seller?.contact_phone && (
            <WhatsAppButton phone={seller.contact_phone} name={seller.name.split(' ')[0]} size="md" />
          )}
        </div>
        {seller && (
          <p className="mt-1 text-sm text-cream/50">
            Alias <span className="font-mono text-gold-soft">{seller.alias}</span>
            {' · '}{sellerKindLabel(seller.kind) ?? 'Sin perfil'}
            {kindBaseCommissions && (
              <> ({kindBaseCommissions[seller.kind ?? 'sin_especificar'] ?? 10}% base)</>
            )}
          </p>
        )}
      </header>

      {error && (
        <div className="rounded-xl border border-bordeaux-light/40 bg-bordeaux-deep/20 p-3 text-sm text-cream/90 mb-4">{error}</div>
      )}

      {loading ? (
        <div className="space-y-3">
          <div className="h-10 rounded bg-ink-soft/60 animate-pulse" />
          <div className="h-32 rounded bg-ink-soft/60 animate-pulse" />
        </div>
      ) : (
        <>
          {!isNew && (
            <Tabs
              className="mb-4 md:mb-6"
              value={tab}
              onChange={setTab}
              tabs={[
                { id: 'data', label: 'Datos', icon: UserRound },
                { id: 'qr', label: 'Código QR', icon: QrCode },
                { id: 'orders', label: 'Ventas e incentivos', icon: ReceiptText },
                { id: 'team', label: 'Equipo', icon: Users },
              ]}
            />
          )}

          {tab === 'data' && (
            <SellerDataSection
              seller={seller}
              isNew={isNew}
              onCreated={handleCreated}
              onUpdated={handleUpdated}
              onDelete={isNew ? undefined : () => setDialog('deactivate')}
              onPermanentDelete={isNew ? undefined : () => setDialog('permanent')}
            />
          )}
          {tab === 'qr' && seller && <SellerQrSection seller={seller} />}
          {tab === 'orders' && seller && <SellerOrdersSection seller={seller} />}
          {tab === 'team' && seller && (
            <div className="space-y-6">
              <TeamAdminPinSection
                seller={seller}
                onUpdated={handleUpdated}
                selectedMemberId={typeof statsSelection === 'number' ? statsSelection : null}
                onSelectMember={handleSelectMemberStats}
              />
              <div ref={statsRef} className="rounded-2xl border border-gold/15 bg-ink-soft/30 p-4 md:p-5 scroll-mt-4">
                <p className="text-sm font-medium text-cream/90 mb-1">Estadísticas por sub-recomendador</p>
                <p className="text-xs text-cream/50 max-w-md mb-4">
                  Ventas, incentivo y liquidación de la cuenta o de una persona puntual del equipo, con filtro de período.
                </p>
                <SellerTeamStatsSection seller={seller} selection={statsSelection} onSelectionChange={setStatsSelection} />
              </div>
            </div>
          )}
        </>
      )}

      <ConfirmDialog
        open={dialog === 'deactivate'}
        danger={false}
        title="Desactivar recomendador"
        message={<p>Se ocultará a <strong className="text-cream">{seller?.name}</strong> del listado activo. Sus ventas históricas e incentivos se conservan, y podés reactivarlo cuando quieras.</p>}
        confirmLabel="Desactivar"
        loading={deleting}
        onConfirm={runDeactivate}
        onCancel={() => setDialog(null)}
      />

      <ConfirmDialog
        open={dialog === 'permanent'}
        title="Eliminar recomendador definitivamente"
        message={<p>Vas a eliminar a <strong className="text-cream">{seller?.name}</strong> de forma permanente. Esta acción no se puede deshacer. Si tiene ventas asociadas, te lo vamos a advertir antes de borrarlas.</p>}
        confirmLabel="Eliminar"
        loading={deleting}
        onConfirm={runPermanentDelete}
        onCancel={() => setDialog(null)}
      />

      <ConfirmDialog
        open={dialog === 'permanent-force'}
        title="Este recomendador tiene ventas"
        message={
          <>
            <p>
              <strong className="text-cream">{seller?.name}</strong> tiene{' '}
              <strong className="text-bordeaux-light">{forceCount} venta(s)</strong> asociada(s).
            </p>
            <p>Si continuás, se eliminarán <strong className="text-cream">el recomendador y todas esas ventas</strong> (con sus pagos e items). Esta acción es <strong>irreversible</strong>.</p>
          </>
        }
        confirmLabel={`Eliminar recomendador y ${forceCount} venta(s)`}
        requireText="ELIMINAR"
        loading={deleting}
        onConfirm={runPermanentDeleteForce}
        onCancel={() => setDialog(null)}
      />
    </div>
  );
}
