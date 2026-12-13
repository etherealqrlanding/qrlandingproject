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
import PresenceDot from '../../components/admin/PresenceDot';
import BackLink from '../../components/ui/BackLink';
import WhatsAppButton from '../../components/admin/WhatsAppButton';
import { ClipboardList, QrCode, ReceiptText, UserRound, Users } from 'lucide-react';
import OrdersList from './OrdersList';
import { toast } from '../../lib/toast';

type Tab = 'data' | 'qr' | 'ordenes' | 'orders' | 'team';
type DeleteDialog = 'deactivate' | 'permanent';

export default function SellerForm() {
  const { id } = useParams<{ id: string }>();
  const isNew = !id || id === 'new';
  const navigate = useNavigate();

  const [tab, setTab] = useState<Tab>('data');
  useTabFromUrl<Tab>(['data', 'qr', 'ordenes', 'orders', 'team'], setTab);
  const [seller, setSeller] = useState<AdminSeller | null>(null);
  const [loading, setLoading] = useState(!isNew);
  const [error, setError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<DeleteDialog | null>(null);
  const [deleting, setDeleting] = useState(false);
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
    setError(null); // si el mismo error se repite, el aviso vuelve a aparecer y la pantalla vuelve a llevar hasta él
    setDeleting(true);
    try {
      await adminApi.sellers.delete(seller.id);
      toast('Recomendador desactivado', { detail: 'Ya no puede entrar al portal ni vender. Sus ventas, liquidaciones y QR se conservan: para verlo en la lista, tildá "Mostrar inactivos".' });
      navigate('/admin/sellers');
    } catch (err) {
      setError((err as AdminApiError).message);
      setDialog(null);
    } finally {
      setDeleting(false);
    }
  };

  // Con ventas no se puede borrar (409): el backend lo rechaza y se sugiere desactivarlo.
  const runPermanentDelete = async () => {
    if (!seller) return;
    setError(null); // si el mismo error se repite, el aviso vuelve a aparecer y la pantalla vuelve a llevar hasta él
    setDeleting(true);
    try {
      await adminApi.sellers.permanentDelete(seller.id);
      toast('Recomendador eliminado', { detail: 'Su código queda retirado: nadie más lo va a poder usar, así un QR impreso no le acredita ventas a otra persona.' });
      navigate('/admin/sellers');
    } catch (err) {
      // Con ventas no se puede borrar (se perderían sus ventas y liquidaciones): se muestra el motivo y se sugiere desactivarlo.
      setError((err as AdminApiError).message);
      setDialog(null);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="p-4 md:p-8 max-w-6xl">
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
        {seller && <PresenceDot online={seller.online} lastSeenAt={seller.last_seen_at} prefix className="mt-1.5 text-sm" />}
      </header>

      {error && (
        <div role="alert" className="rounded-xl border border-bordeaux-light/40 bg-bordeaux-deep/20 p-3 text-sm text-cream/90 mb-4">{error}</div>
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
                { id: 'ordenes', label: 'Órdenes', icon: ClipboardList },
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
          {/* Todas sus órdenes, con los mismos filtros y acciones que la pantalla Órdenes (key: al cambiar de recomendador arranca de cero). */}
          {tab === 'ordenes' && seller && <OrdersList key={seller.id} fixedSeller={seller} />}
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
    </div>
  );
}
