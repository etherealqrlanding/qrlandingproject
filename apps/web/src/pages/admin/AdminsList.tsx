import RotatingSubtitle from '../../components/ui/RotatingSubtitle';
import { useEffect, useState } from 'react';
import SimpleSelect from '../../components/SimpleSelect';
import { adminApi, AdminApiError, type AdminUserRow } from '../../lib/adminApi';
import { useAdminAuth } from '../../hooks/useAdminAuth';
import ConfirmDialog from '../../components/ConfirmDialog';
import BackClose from '../../components/BackClose';
import { X } from 'lucide-react';
import ActiveBadge from '../../components/ui/ActiveBadge';
import { Plus } from 'lucide-react';
import { confirmDialog } from '../../lib/dialogs';
import { toast } from '../../lib/toast';

const ROLE_LABELS: Record<AdminUserRow['role'], string> = {
  super_admin: 'Super admin',
  admin: 'Admin',
  operator: 'Operador',
};

const ROLE_OPTIONS = [{ value: 'admin', label: 'Admin' }, { value: 'operator', label: 'Operador' }, { value: 'super_admin', label: 'Super admin' }];

// Fecha corta (día/mes/año hora:minutos) para que la columna no ocupe de más.
function lastLogin(iso: string | null | undefined): string {
  if (!iso) return 'Nunca';
  return new Date(iso).toLocaleString('es-AR', { day: 'numeric', month: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'America/Argentina/Buenos_Aires' });
}

function AdminActions({ a, disabled, onToggle, onDelete }: Readonly<{
  a: AdminUserRow; disabled: boolean; onToggle: (a: AdminUserRow) => void; onDelete: (a: AdminUserRow) => void;
}>) {
  return (
    <>
      <button type="button" disabled={disabled} onClick={() => onToggle(a)} className="btn-ghost !px-2.5 !py-1 text-xs whitespace-nowrap">
        {a.is_active ? 'Desactivar' : 'Activar'}
      </button>
      <button type="button" disabled={disabled} onClick={() => onDelete(a)} className="btn-danger !px-2.5 !py-1 text-xs whitespace-nowrap">
        Eliminar
      </button>
    </>
  );
}

function InviteModal({
  onClose, onInvited,
}: Readonly<{ onClose: () => void; onInvited: (result: AdminUserRow) => void }>) {
  const [email, setEmail] = useState('');
  const [fullName, setFullName] = useState('');
  const [role, setRole] = useState<AdminUserRow['role']>('admin');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSaving(true);
    try {
      const result = await adminApi.admins.invite({
        email: email.trim().toLowerCase(),
        full_name: fullName.trim() || null,
        role,
      });
      if (!result.email_sent) {
        setNotice(
          `Se agregó como ${ROLE_LABELS[role]}, pero no se pudo enviar el email automático` +
          (result.email_error ? ` (${result.email_error})` : '') +
          '. Copiá y mandale este link a mano: ' + result.link,
        );
        onInvited(result.admin);
        return;
      }
      onInvited(result.admin);
      onClose();
      toast(`Invitación enviada a ${email.trim().toLowerCase()}`, { detail: 'Le llega un email para elegir su contraseña y entrar al panel.' });
    } catch (err) {
      setError(err instanceof AdminApiError ? err.message : 'No se pudo invitar. Probá de nuevo.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-ink/85 backdrop-blur-sm animate-modal-backdrop">
      <BackClose onClose={onClose} />
      <div className="min-h-full flex items-start justify-center p-4 py-8">
        <div className="relative w-full max-w-md rounded-2xl bg-ink-soft border border-gold/20 p-7 animate-modal-panel">
          <button
            type="button" onClick={onClose} aria-label="Cerrar"
            className="absolute right-4 top-4 flex h-9 w-9 items-center justify-center rounded-xl border border-cream/15 bg-ink/60 text-cream/70 hover:text-cream active:scale-95 transition"
          >
            <X className="h-4 w-4" strokeWidth={2} aria-hidden />
          </button>
          <p className="text-xs uppercase tracking-[0.3em] text-gold-soft">Panel de administración</p>
          <h2 className="mt-2 mb-5 font-display text-2xl text-cream">Invitar admin</h2>

          {notice ? (
            <div className="space-y-4">
              <div className="rounded-md border border-gold/30 bg-gold/5 p-3 text-sm text-cream/90 break-all">
                {notice}
              </div>
              <button type="button" onClick={onClose} className="btn-primary w-full">Listo</button>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              <label className="block">
                <span className="block text-[13px] sm:text-sm font-medium text-cream/80 mb-1">Email</span>
                <input
                  type="email" required value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="nombre@email.com" className="input"
                />
              </label>
              <label className="block">
                <span className="block text-[13px] sm:text-sm font-medium text-cream/80 mb-1">Nombre (opcional)</span>
                <input
                  type="text" value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Nombre y apellido" className="input"
                />
              </label>
              <label className="block">
                <span className="block text-[13px] sm:text-sm font-medium text-cream/80 mb-1">Rol</span>
                <SimpleSelect
                  value={role}
                  onChange={(v) => setRole(v as AdminUserRow['role'])}
                  options={[
                    { value: 'admin', label: 'Admin — CRUD de productos, ventas y recomendadores' },
                    { value: 'operator', label: 'Operador — consulta y estados de órdenes' },
                    { value: 'super_admin', label: 'Super admin — acceso total, incluido gestionar admins' },
                  ]}
                />
              </label>

              {error && <p role="alert" className="text-sm text-bordeaux-light">{error}</p>}

              <p className="text-xs text-cream/40">
                Si el email ya existe (por ejemplo, es también recomendador), no se crea una cuenta
                nueva: se le agrega el acceso a la misma cuenta y se le manda un link para
                confirmar el acceso.
              </p>

              <button type="submit" disabled={saving || !email.trim()} className="btn-primary w-full disabled:opacity-50">
                {saving ? 'Invitando...' : 'Invitar'}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}

export default function AdminsList() {
  const { me } = useAdminAuth();
  const [admins, setAdmins] = useState<AdminUserRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showInvite, setShowInvite] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<AdminUserRow | null>(null);
  const [deleting, setDeleting] = useState(false);

  const load = () => {
    adminApi.admins.list()
      .then(setAdmins)
      .catch((err) => setError((err as Error).message));
  };

  useEffect(load, []);

  const handleRoleChange = async (admin: AdminUserRow, role: AdminUserRow['role']) => {
    setBusyId(admin.id);
    setError(null);
    try {
      const updated = await adminApi.admins.update(admin.id, { role });
      setAdmins((prev) => prev?.map((a) => (a.id === updated.id ? updated : a)) ?? prev);
      toast('Rol actualizado');
    } catch (err) {
      setError(err instanceof AdminApiError ? err.message : 'No se pudo cambiar el rol.');
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleActive = async (admin: AdminUserRow) => {
    const desactivar = admin.is_active;
    const ok = await confirmDialog(
      desactivar
        ? <p>Vas a <strong className="text-cream">desactivar</strong> a <strong className="text-cream">{admin.email}</strong>: no va a poder entrar al panel hasta que lo vuelvas a activar (puede tardar hasta 1 minuto en aplicarse).</p>
        : <p>Vas a <strong className="text-cream">activar</strong> a <strong className="text-cream">{admin.email}</strong>: va a poder entrar al panel de nuevo.</p>,
      { title: desactivar ? 'Desactivar admin' : 'Activar admin', confirmLabel: desactivar ? 'Desactivar' : 'Activar', danger: desactivar },
    );
    if (!ok) return;
    setBusyId(admin.id);
    setError(null);
    try {
      const updated = await adminApi.admins.update(admin.id, { is_active: !admin.is_active });
      setAdmins((prev) => prev?.map((a) => (a.id === updated.id ? updated : a)) ?? prev);
      toast(admin.is_active ? 'Admin desactivado' : 'Admin activado', { detail: admin.is_active ? 'Ya no puede entrar al panel (tarda hasta 1 minuto en aplicarse).' : 'Ya puede volver a entrar al panel.' });
    } catch (err) {
      setError(err instanceof AdminApiError ? err.message : 'No se pudo actualizar el estado.');
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    setError(null);
    try {
      await adminApi.admins.delete(deleteTarget.id);
      setAdmins((prev) => prev?.filter((a) => a.id !== deleteTarget.id) ?? prev);
      toast('Admin eliminado');
      setDeleteTarget(null);
    } catch (err) {
      setError(err instanceof AdminApiError ? err.message : 'No se pudo eliminar el admin.');
      setDeleteTarget(null);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="p-4 md:p-8 max-w-5xl">
      <header className="flex flex-wrap items-center justify-between gap-3 mb-4 md:mb-8">
        <div>
          <p className="text-xs uppercase tracking-[0.3em] text-gold-soft">Panel administrativo</p>
          <h1 className="mt-1 font-display text-[1.65rem] md:text-4xl text-cream">Admins</h1>
          <RotatingSubtitle
            lines={[
              "Quién puede entrar al panel y con qué rol",
              "Super admin: todo. Admin: todo lo operativo. Operador: consulta y cambia estados de órdenes",
              "Si desactivás a alguien, el cambio puede tardar hasta 1 minuto en aplicarse",
              "Al invitar a un admin le llega un mail con el acceso",
            ]}
          />
        </div>
        <button type="button" onClick={() => setShowInvite(true)} className="btn-primary">
          <Plus className="h-4 w-4" strokeWidth={2.3} aria-hidden /> Invitar admin
        </button>
      </header>

      {error && (
        <div role="alert" className="rounded-xl border border-bordeaux-light/40 bg-bordeaux-deep/20 p-3 text-sm text-cream/90 mb-4">{error}</div>
      )}

      {!admins && !error && (
        <div className="space-y-3">
          {['sk-a', 'sk-b'].map((k) => (
            <div key={k} className="h-14 rounded-2xl bg-ink-soft/60 animate-pulse" />
          ))}
        </div>
      )}

      {admins && admins.length > 0 && (
        <>
          {/* Celular y tablet: tarjetas compactas */}
          <div className="xl:hidden space-y-2.5">
            {admins.map((a) => {
              const isSelf = a.id === me?.admin.id;
              return (
                <div key={a.id} className="rounded-2xl border border-gold/15 bg-ink-soft/40 px-4 py-3 shadow-md shadow-black/20">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-cream text-sm font-medium truncate">
                        {a.full_name ?? a.email}
                        {isSelf && <span className="ml-1.5 text-[10px] font-normal text-cream/30">(vos)</span>}
                      </p>
                      {a.full_name && <p className="text-xs text-cream/40 truncate">{a.email}</p>}
                      <p className="mt-0.5 text-[11px] text-cream/30">Último login: {lastLogin(a.last_login_at)}</p>
                    </div>
                    <ActiveBadge active={a.is_active} />
                  </div>
                  <div className="mt-2.5 flex flex-wrap items-center gap-2">
                    <SimpleSelect
                      size="sm"
                      className="w-36 shrink-0"
                      ariaLabel="Rol"
                      value={a.role}
                      disabled={isSelf || busyId === a.id}
                      onChange={(v) => handleRoleChange(a, v as AdminUserRow['role'])}
                      options={ROLE_OPTIONS}
                    />
                    <div className="ml-auto flex items-center gap-2 shrink-0">
                      <AdminActions a={a} disabled={isSelf || busyId === a.id} onToggle={handleToggleActive} onDelete={setDeleteTarget} />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Escritorio: tabla compacta. Anchos automáticos (no table-fixed): el selector y los botones
              no se pueden partir, y con columnas fijas en porcentaje se salían y pisaban "Último login" y
              "Estado" (07/12). El email va debajo del nombre para que entre todo sin scroll. */}
          <div className="hidden xl:block rounded-2xl border border-gold/15 overflow-hidden bg-ink-soft/20 shadow-lg shadow-black/20">
            <table className="w-full text-sm">
              <thead className="bg-ink-soft/60 text-cream/60 text-[11px] font-medium uppercase tracking-wider border-b border-gold/15">
                <tr>
                  <th className="text-left py-2.5 px-4">Admin</th>
                  <th className="text-left py-2.5 px-3 w-40">Rol</th>
                  <th className="text-left py-2.5 px-3 whitespace-nowrap">Último login</th>
                  <th className="text-left py-2.5 px-3">Estado</th>
                  <th className="py-2.5 px-4"><span className="sr-only">Acciones</span></th>
                </tr>
              </thead>
              <tbody>
                {admins.map((a) => {
                  const isSelf = a.id === me?.admin.id;
                  return (
                    <tr key={a.id} className="border-t border-gold/5 hover:bg-gold/5">
                      <td className="py-2 px-4 max-w-0 w-full">
                        <p className="text-cream text-[13px] truncate">
                          {a.full_name ?? a.email}
                          {isSelf && <span className="ml-1.5 text-[10px] text-cream/30">(vos)</span>}
                        </p>
                        {a.full_name && <p className="text-cream/45 text-xs truncate">{a.email}</p>}
                      </td>
                      <td className="py-2 px-3">
                        <SimpleSelect
                          size="sm"
                          className="w-36"
                          ariaLabel="Rol"
                          value={a.role}
                          disabled={isSelf || busyId === a.id}
                          onChange={(v) => handleRoleChange(a, v as AdminUserRow['role'])}
                          options={ROLE_OPTIONS}
                        />
                      </td>
                      <td className="py-2 px-3 text-cream/50 text-xs whitespace-nowrap">{lastLogin(a.last_login_at)}</td>
                      <td className="py-2 px-3"><ActiveBadge active={a.is_active} /></td>
                      <td className="py-2 px-4">
                        <div className="flex items-center justify-end gap-2">
                          <AdminActions a={a} disabled={isSelf || busyId === a.id} onToggle={handleToggleActive} onDelete={setDeleteTarget} />
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}

      {showInvite && (
        <InviteModal
          onClose={() => setShowInvite(false)}
          onInvited={(admin) => setAdmins((prev) => {
            if (!prev) return [admin];
            const exists = prev.some((a) => a.id === admin.id);
            return exists ? prev.map((a) => (a.id === admin.id ? admin : a)) : [...prev, admin];
          })}
        />
      )}

      <ConfirmDialog
        open={deleteTarget != null}
        title="Eliminar admin definitivamente"
        message={
          <>
            <p>
              Vas a eliminar a <strong className="text-cream">{deleteTarget?.full_name ?? deleteTarget?.email}</strong> ({deleteTarget?.email}).
              Pierde el acceso al panel para siempre — esta acción no se puede deshacer.
            </p>
            <p className="text-xs text-cream/50">
              Si esta misma cuenta también es el login de un recomendador, ese acceso se conserva.
            </p>
          </>
        }
        confirmLabel="Eliminar"
        requireText="ELIMINAR"
        loading={deleting}
        onConfirm={handleDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
