import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { adminApi, AdminApiError, type AdminCategory, type AdminProductDetail } from '../../lib/adminApi';
import { useTabFromUrl } from '../../lib/useUrlTarget';
import OptionsEditor from './sections/OptionsEditor';
import ImagesEditor from './sections/ImagesEditor';
import ProductLogoEditor from './sections/ProductLogoEditor';
import GeneralSection from './sections/GeneralSection';
import ProductAvailabilityEditor from './sections/ProductAvailabilityEditor';
import MenuEditor from './sections/MenuEditor';
import CommissionSection from './sections/CommissionSection';
import ConfirmDialog from '../../components/ConfirmDialog';
import Tabs from '../../components/ui/Tabs';
import BackLink from '../../components/ui/BackLink';
import { CalendarDays, Images, Info, Layers, Percent, UtensilsCrossed } from 'lucide-react';
import { toast } from '../../lib/toast';

type Tab = 'general' | 'options' | 'menu' | 'availability' | 'images' | 'commission';
type DeleteDialog = 'deactivate' | 'hard';

export default function ProductForm() {
  const { id } = useParams<{ id: string }>();
  const isNew = !id || id === 'new';
  const navigate = useNavigate();

  const [tab, setTab] = useState<Tab>('general');
  useTabFromUrl<Tab>(['general', 'options', 'menu', 'availability', 'images', 'commission'], setTab);
  const [product, setProduct] = useState<AdminProductDetail | null>(null);
  const [categories, setCategories] = useState<AdminCategory[]>([]);
  const [loading, setLoading] = useState(!isNew);
  const [error, setError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<DeleteDialog | null>(null);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    adminApi.categories.list().then(setCategories).catch(() => { /* ignore for now */ });
  }, []);

  useEffect(() => {
    if (isNew) return;
    setLoading(true);
    adminApi.products.get(Number(id))
      .then(setProduct)
      .catch((err) => setError((err as Error).message))
      .finally(() => setLoading(false));
  }, [id, isNew]);

  const handleCreated = (newProduct: AdminProductDetail) => {
    navigate(`/admin/products/${newProduct.id}`, { replace: true });
    setProduct(newProduct);
  };

  const handleUpdated = (updated: AdminProductDetail) => setProduct(updated);

  const runDeactivate = async () => {
    if (!product) return;
    setDeleting(true);
    try {
      await adminApi.products.delete(product.id);
      toast('Casa desactivada', { detail: 'Ya no aparece en la web ni en el portal. Sus reservas siguen igual. La podés volver a activar desde Productos.' });
      navigate('/admin/products');
    } catch (err) {
      setError(err instanceof AdminApiError ? err.message : (err as Error).message);
      setDialog(null);
    } finally {
      setDeleting(false);
    }
  };

  const runHardDelete = async () => {
    if (!product) return;
    setDeleting(true);
    try {
      await adminApi.products.delete(product.id, { hard: true });
      toast('Casa eliminada', { detail: 'Ya no aparece en la web, el portal ni el panel.' });
      navigate('/admin/products');
    } catch (err) {
      // 409 = aparece en órdenes históricas: solo se puede desactivar.
      setError(err instanceof AdminApiError ? err.message : (err as Error).message);
      setDialog(null);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="p-4 md:p-8 max-w-6xl">
      <BackLink to="/admin/products">Volver al listado</BackLink>

      <header className="mt-3 mb-4 md:mb-6">
        <h1 className="font-display text-[1.65rem] md:text-4xl text-cream">
          {isNew ? 'Nuevo producto' : product?.name ?? 'Cargando...'}
        </h1>
        {product && (
          <p className="mt-1 text-sm text-cream/50">{product.venue_name} · /{product.slug}</p>
        )}
      </header>

      {error && (
        <div role="alert" className="rounded-xl border border-bordeaux-light/40 bg-bordeaux-deep/20 p-3 text-sm text-cream/90 mb-4">
          {error}
        </div>
      )}

      {loading && (
        <div className="space-y-3">
          <div className="h-10 rounded bg-ink-soft/60 animate-pulse" />
          <div className="h-32 rounded bg-ink-soft/60 animate-pulse" />
        </div>
      )}

      {!loading && (
        <>
          {!isNew && (
            <Tabs
              className="mb-4 md:mb-6"
              value={tab}
              onChange={setTab}
              tabs={[
                { id: 'general', label: 'Datos generales', icon: Info },
                { id: 'options', label: `Tiers / Opciones (${product?.options.length ?? 0})`, icon: Layers },
                { id: 'menu', label: 'Menú', icon: UtensilsCrossed },
                { id: 'availability', label: 'Disponibilidad por fecha', icon: CalendarDays },
                { id: 'images', label: `Imágenes (${product?.images.length ?? 0})`, icon: Images },
                { id: 'commission', label: 'Comisión', icon: Percent },
              ]}
            />
          )}

          {tab === 'general' && (
            <GeneralSection
              product={product}
              categories={categories}
              isNew={isNew}
              onCreated={handleCreated}
              onUpdated={handleUpdated}
              onDelete={isNew ? undefined : () => setDialog('deactivate')}
              onHardDelete={isNew ? undefined : () => setDialog('hard')}
            />
          )}
          {tab === 'options' && product && (
            <OptionsEditor product={product} onChange={handleUpdated} />
          )}
          {tab === 'menu' && product && (
            <MenuEditor product={product} onChange={handleUpdated} />
          )}
          {tab === 'availability' && product && (
            <ProductAvailabilityEditor product={product} />
          )}
          {tab === 'images' && product && (
            <>
              <ProductLogoEditor product={product} onChange={handleUpdated} />
              <ImagesEditor product={product} onChange={handleUpdated} />
            </>
          )}
          {tab === 'commission' && product && (
            <CommissionSection product={product} onChange={handleUpdated} />
          )}
        </>
      )}

      <ConfirmDialog
        open={dialog === 'deactivate'}
        danger={false}
        title="Desactivar producto"
        message={<p>Se ocultará <strong className="text-cream">{product?.name}</strong> de la web pública, pero queda en la base y podés reactivarlo cuando quieras. No afecta a las órdenes existentes.</p>}
        confirmLabel="Desactivar"
        loading={deleting}
        onConfirm={runDeactivate}
        onCancel={() => setDialog(null)}
      />

      <ConfirmDialog
        open={dialog === 'hard'}
        title="Eliminar producto definitivamente"
        message={
          <>
            <p>Vas a eliminar <strong className="text-cream">{product?.name}</strong> de forma permanente, junto con sus tiers, imágenes y cupos. Esta acción no se puede deshacer.</p>
            <p className="text-cream/50">Si el producto aparece en órdenes históricas, no se podrá borrar (solo desactivar) para preservar el historial de ventas.</p>
          </>
        }
        confirmLabel="Eliminar definitivamente"
        requireText="ELIMINAR"
        loading={deleting}
        onConfirm={runHardDelete}
        onCancel={() => setDialog(null)}
      />
    </div>
  );
}
