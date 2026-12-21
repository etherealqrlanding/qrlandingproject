import { useEffect, useState } from 'react';
import SimpleSelect from '../../../components/SimpleSelect';
import { adminApi, AdminApiError, type AdminSeller } from '../../../lib/adminApi';
import { SELLER_KINDS, sellerKindSuggestsCash } from '../../../lib/sellerKinds';
import InvitePortalSection from './InvitePortalSection';
import Checkbox from '../../../components/Checkbox';
import { confirmDialog } from '../../../lib/dialogs';
import { asAlias } from '../../../lib/referral';
import { toast } from '../../../lib/toast';
import { WELCOME_MODES, PUBLIC_NAME_MAX, type WelcomeMode } from '../../../lib/sellerWelcome';
import SellerWelcomeCard from '../../../components/SellerWelcomeCard';

interface Props {
  seller: AdminSeller | null;
  isNew: boolean;
  onCreated: (s: AdminSeller) => void;
  onUpdated: (s: AdminSeller) => void;
  onDelete?: () => void;
  onPermanentDelete?: () => void;
}

const empty = {
  code: '', alias: '', name: '',
  contact_email: '', contact_phone: '',
  kind: '',
  notes: '', is_active: true, is_permanent: false, card_enabled: true, is_house: false,
  landing_customization_enabled: false,
  team_enabled: false,
  team_pin_required: true,
  whatsapp_button_enabled: false,
  welcome_mode: 'neutro' as WelcomeMode,
  public_name: '',
};

export default function SellerDataSection({ seller, isNew, onCreated, onUpdated, onDelete, onPermanentDelete }: Readonly<Props>) {
  const [form, setForm] = useState(() => seller ? { ...empty, ...seller } : { ...empty });
  const [emailConfirm, setEmailConfirm] = useState(() => seller?.contact_email ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  // Comisión base del perfil elegido -- solo informativa acá (se configura en
  // Configuración → Comisión base por perfil). El ajuste por producto se ve en el
  // editor de cada producto (solapa "Comisión").
  const [kindBaseCommissions, setKindBaseCommissions] = useState<Record<string, number> | null>(null);

  useEffect(() => {
    adminApi.settings.getSellerKindCommission().then(setKindBaseCommissions).catch(() => {});
  }, []);

  useEffect(() => {
    if (seller) {
      setForm({ ...empty, ...seller });
      setEmailConfirm(seller.contact_email ?? '');
      setDirty(false);
    }
  }, [seller]);

  const emailMismatch = (form.contact_email ?? '').trim() !== ''
    && (form.contact_email ?? '').trim().toLowerCase() !== emailConfirm.trim().toLowerCase();

  const update = <K extends keyof typeof form>(key: K, value: typeof form[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    setDirty(true);
  };

  const generateCode = () => {
    const random = Math.random().toString(36).slice(2, 6).toUpperCase();
    const prefix = (form.kind || 'VEN').slice(0, 3).toUpperCase();
    update('code', `${prefix}-${random}`);
  };

  const suggestAlias = async () => {
    try {
      const { alias } = await adminApi.sellers.suggestAlias();
      update('alias', alias);
    } catch (err) {
      setError((err as AdminApiError).message);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (emailMismatch) {
      setError('El email y su confirmación no coinciden.');
      return;
    }
    // El alias se escribe como se dicte ("Foco Toró") y se guarda en su forma canónica.
    const alias = form.alias ? asAlias(form.alias) : null;
    if (form.alias && !alias) {
      setError('El alias son dos palabras en minúsculas separadas por un punto, por ejemplo foco.toro.');
      return;
    }
    // Cambiar el alias de alguien que ya lo repartió deja de valer el anterior: se confirma antes.
    if (!isNew && seller && alias && alias !== seller.alias) {
      const ok = await confirmDialog(
        <p>Vas a cambiar el alias de <strong className="text-cream">{seller.name}</strong> de <strong className="text-cream">{seller.alias}</strong> a <strong className="text-cream">{alias}</strong>. Si ya se lo pasó a sus clientes, el alias anterior <strong className="text-cream">sigue funcionando</strong> (igual que su código y sus QR impresos), pero ya no se va a mostrar.</p>,
        { title: 'Cambiar alias', confirmLabel: 'Cambiar alias', danger: false },
      );
      if (!ok) return;
    }
    if ((form.welcome_mode ?? 'neutro') === 'hotel' && !(form.public_name ?? '').trim()) {
      setError('Para presentar como Hotel hace falta el nombre que ve el pasajero (por ejemplo "Hotel Carsson").');
      return;
    }
    setSaving(true);
    try {
      // commission_percent ya no se edita acá -- se omite explícitamente para no
      // reenviar el valor legado tal cual viene (string) y que el backend lo rechace.
      const formWithoutCommission: Record<string, unknown> = { ...form };
      delete formWithoutCommission.commission_percent;
      const payload = {
        ...formWithoutCommission,
        alias: alias ?? undefined,
        contact_email: form.contact_email || null,
        contact_phone: form.contact_phone || null,
        kind: form.kind || null,
        notes: form.notes || null,
        welcome_mode: form.welcome_mode ?? 'neutro',
        public_name: (form.public_name ?? '').trim() || null,
      };
      if (isNew) {
        const created = await adminApi.sellers.create(payload);
        toast('Recomendador creado', { detail: 'Ya tiene su QR listo para descargar. Siguiente paso: invitalo al portal desde la pestaña Datos (Acceso al portal).' });
        onCreated(created);
      } else if (seller) {
        const updated = await adminApi.sellers.update(seller.id, payload);
        toast('Cambios del recomendador guardados');
        onUpdated(updated);
        setDirty(false);
      }
    } catch (err) {
      const e2 = err as AdminApiError;
      setError(e2.message + (e2.details ? `\n${JSON.stringify(e2.details, null, 2)}` : ''));
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-6 max-w-6xl">
      {error && (
        <pre role="alert" className="rounded-md border border-bordeaux-light/40 bg-bordeaux-deep/20 p-3 text-xs text-cream/90 whitespace-pre-wrap">{error}</pre>
      )}

      {/* Escritorio ancho: datos a la izquierda y permisos a la derecha (07/12: en una columna de 768 px
          había que bajar mucho). En celular y tablet, una sola columna como antes. */}
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)] xl:items-start">
      <section className="rounded-2xl border border-gold/15 bg-ink-soft/30 p-5 md:p-6 space-y-5">
      <p className="text-xs uppercase tracking-[0.2em] text-gold-soft">Datos y contacto</p>
      <div className="grid sm:grid-cols-2 gap-4">
        <Field label="Nombre / Razón social" required>
          <input type="text" required maxLength={160}
            value={form.name} onChange={(e) => update('name', e.target.value)} className="input" />
        </Field>
        <Field label="Perfil" hint="Solo define la comisión base y los permisos sugeridos. Ya no cambia lo que ve el pasajero.">
          <SimpleSelect
            value={form.kind ?? ''}
            onChange={(kind) => {
              // Sugerencia, no imposición: al elegir un perfil pre-tildamos "vendedor
              // permanente" según lo típico de ese perfil (Recepción/Agencias sí,
              // el resto no) — el admin puede seguir ajustándolo a mano después.
              setForm((prev) => ({ ...prev, kind, is_permanent: sellerKindSuggestsCash(kind) }));
              setDirty(true);
            }}
            options={[{ value: '', label: 'Sin especificar' }, ...SELLER_KINDS.map((k) => ({ value: k.value, label: `${k.icon} ${k.label}` }))]}
          />
        </Field>
        <Field
          label="Alias"
          hint={isNew
            ? 'Dos palabras con un punto, para dictarlo fácil: tangoqr.net/foco.toro. Si lo dejás vacío se genera uno solo.'
            : 'Lo que el recomendador le dice al cliente: tangoqr.net/' + (form.alias || 'foco.toro') + '. El anterior sigue funcionando.'}
        >
          <div className="flex gap-2">
            <input
              type="text" maxLength={30}
              value={form.alias ?? ''}
              onChange={(e) => update('alias', e.target.value)}
              placeholder="foco.toro"
              autoCapitalize="none" autoCorrect="off" spellCheck={false}
              className="input font-mono"
            />
            <button type="button" onClick={suggestAlias} className="btn-ghost text-xs whitespace-nowrap">
              Sugerir otro
            </button>
          </div>
        </Field>
        <Field
          label="Código del QR (histórico)"
          required
          hint="Sigue funcionando para los QR ya impresos: tangoqr.net/?ref=CODIGO. Solo letras, números, guion y guion bajo."
        >
          <div className="flex gap-2">
            <input
              type="text" required maxLength={32} minLength={3}
              pattern="[A-Za-z0-9_-]{3,32}"
              value={form.code}
              onChange={(e) => update('code', e.target.value)}
              className="input font-mono"
              disabled={!isNew}
            />
            {isNew && (
              <button type="button" onClick={generateCode} className="btn-ghost text-xs whitespace-nowrap">
                Generar
              </button>
            )}
          </div>
        </Field>
        <Field label="Comisión base de este perfil" hint="Se configura por perfil en Configuración → Comisión base por perfil. Cada producto puede además ajustarla (para arriba, para abajo, o con un override puntual para este perfil).">
          <div className="input flex items-center text-cream/70">
            {kindBaseCommissions
              ? `${kindBaseCommissions[form.kind || 'sin_especificar'] ?? 10}%`
              : '—'}
          </div>
        </Field>
      </div>

      <div className="grid sm:grid-cols-2 gap-4">
        <Field label="Email de contacto" hint="Se usa para notificarle sus incentivos">
          <input
            type="email" maxLength={160}
            value={form.contact_email ?? ''}
            onChange={(e) => update('contact_email', e.target.value)}
            className="input"
          />
        </Field>
        <Field label="Confirmar email">
          <input
            type="email" maxLength={160}
            value={emailConfirm}
            onChange={(e) => setEmailConfirm(e.target.value)}
            className={`input ${emailMismatch ? 'border-bordeaux-light/60' : ''}`}
            autoComplete="off"
            onPaste={(e) => e.preventDefault()}
          />
          {emailMismatch && (
            <p className="mt-1 text-xs text-bordeaux-light">⚠ El email y su confirmación no coinciden.</p>
          )}
        </Field>
      </div>

      <Field
        label="Teléfono / WhatsApp"
        hint='Sin "+" ni espacios ni guiones: código de país + código de área (sin el 0) + número (sin el 15). Ej: Buenos Aires → 5491132368312. Habilita el botón de WhatsApp en su ficha.'
      >
        <input
          type="tel" maxLength={40}
          value={form.contact_phone ?? ''}
          onChange={(e) => update('contact_phone', e.target.value)}
          className="input font-mono"
        />
      </Field>

      <Field label="Notas internas" hint="No se le muestra al recomendador. Para tu referencia.">
        <textarea
          rows={4} maxLength={1000}
          value={form.notes ?? ''}
          onChange={(e) => update('notes', e.target.value)}
          className="input"
        />
      </Field>
      </section>

      <section className="rounded-2xl border border-gold/15 bg-ink-soft/30 p-5 md:p-6 space-y-4 xl:col-span-2">
      <p className="text-xs uppercase tracking-[0.2em] text-gold-soft">Qué ve el pasajero al escanear el QR</p>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)] lg:items-start">
        <div className="space-y-4">
          <Field label="Presentación al pasajero" hint={WELCOME_MODES.find((m) => m.value === (form.welcome_mode ?? 'neutro'))?.hint}>
            <SimpleSelect
              value={form.welcome_mode ?? 'neutro'}
              onChange={(v) => update('welcome_mode', v as WelcomeMode)}
              options={WELCOME_MODES.map((m) => ({ value: m.value, label: m.label }))}
            />
          </Field>
          <Field
            label="Nombre que ve el pasajero"
            required={(form.welcome_mode ?? 'neutro') === 'hotel'}
            hint={(form.welcome_mode ?? 'neutro') === 'hotel'
              ? 'Es el único nombre que se muestra, una sola vez. Ej: "Hotel Carsson". "Nombre / Razón social" queda solo para uso interno.'
              : 'Solo se usa al presentar como Hotel. En Neutro y Conserje no se muestra.'}
          >
            <input
              type="text" maxLength={PUBLIC_NAME_MAX}
              value={form.public_name ?? ''}
              onChange={(e) => update('public_name', e.target.value)}
              disabled={(form.welcome_mode ?? 'neutro') !== 'hotel'}
              placeholder="Hotel Carsson"
              className="input disabled:opacity-50"
            />
            <p className="mt-1 text-[11px] text-cream/40">{(form.public_name ?? '').length}/{PUBLIC_NAME_MAX}</p>
          </Field>
          <p className="text-xs text-cream/50">El Perfil, el nombre interno y etiquetas como "Habitaciones" o "Recepción" nunca se muestran al pasajero. El código del QR no cambia.</p>
        </div>
        <div>
          <p className="text-[10px] uppercase tracking-[0.2em] text-cream/40 mb-2">Vista previa (español)</p>
          <div className="rounded-2xl border border-gold/20 bg-[#0d0a0a] overflow-hidden max-w-sm">
            <SellerWelcomeCard
              welcomeMode={form.welcome_mode}
              publicName={form.public_name}
              kind={form.kind}
              isPermanent={form.is_permanent ?? false}
              cardOn={form.card_enabled ?? true}
              pixOn={form.card_enabled ?? true}
            />
          </div>
        </div>
      </div>
      </section>

      <section className="rounded-2xl border border-gold/15 bg-ink-soft/30 p-5 md:p-6">
      <p className="text-xs uppercase tracking-[0.2em] text-gold-soft mb-4">Permisos y opciones</p>
      <div className="space-y-3">
        <label className="inline-flex items-center gap-2">
          <Checkbox
            checked={form.is_active}
            onChange={async (checked) => {
              // En un recomendador ya creado, cambiar esto afecta sus QR y las ventas nuevas: se confirma antes.
              if (!isNew) {
                const nombre = form.name || 'este recomendador';
                const ok = await confirmDialog(
                  checked
                    ? <p>Vas a <strong className="text-cream">activar</strong> a <strong className="text-cream">{nombre}</strong>: sus QR vuelven a ser válidos y las nuevas ventas se le atribuyen. Se aplica al guardar.</p>
                    : <p>Vas a <strong className="text-cream">desactivar</strong> a <strong className="text-cream">{nombre}</strong>: sus QR dejan de ser válidos y las nuevas ventas no se le atribuyen. Sus ventas históricas se conservan. Se aplica al guardar.</p>,
                  { title: checked ? 'Activar recomendador' : 'Desactivar recomendador', confirmLabel: checked ? 'Activar' : 'Desactivar', danger: !checked },
                );
                if (!ok) return;
              }
              update('is_active', checked);
            }}
          />
          <span className="text-cream/80">Activo (los QR son válidos y las nuevas ventas se atribuyen)</span>
        </label>
        <label className="inline-flex items-center gap-2">
          <Checkbox
            checked={form.is_permanent ?? false}
            onChange={(checked) => {
              if (!checked && !form.card_enabled) {
                setError('Tiene que quedar al menos un medio de pago habilitado (Tarjeta o Pago manual).');
                return;
              }
              update('is_permanent', checked);
            }}
          />
          <span className="text-cream/80">
            Pago manual habilitado
            <span className="ml-2 text-xs text-cream/50">(recomendador permanente — habilita el cobro en efectivo desde el checkout)</span>
          </span>
        </label>
        <label className="inline-flex items-center gap-2">
          <Checkbox
            checked={form.card_enabled ?? true}
            onChange={(checked) => {
              if (!checked && !form.is_permanent) {
                setError('Tiene que quedar al menos un medio de pago habilitado (Tarjeta o Pago manual).');
                return;
              }
              update('card_enabled', checked);
            }}
          />
          <span className="text-cream/80">
            Tarjeta habilitada
            <span className="ml-2 text-xs text-cream/50">(Tarjeta + Pix — lo controla solo el admin de la plataforma)</span>
          </span>
        </label>
        <label className="inline-flex items-center gap-2">
          <Checkbox checked={form.is_house ?? false} onChange={(checked) => update('is_house', checked)} />
          <span className="text-cream/80">
            Cuenta propia (agencia)
            <span className="ml-2 text-xs text-cream/50">
              no es un afiliado externo — se excluye del revenue/incentivos del listado de recomendadores
            </span>
          </span>
        </label>
        <label className="inline-flex items-center gap-2">
          <Checkbox checked={form.whatsapp_button_enabled ?? false} onChange={(checked) => update('whatsapp_button_enabled', checked)} />
          <span className="text-cream/80">
            Botón flotante de WhatsApp en su portal
            <span className="ml-2 text-xs text-cream/50">
              (para que nos contacte rápido -- pensado para recomendadores más estables/de confianza, no para ocasionales)
            </span>
          </span>
        </label>
        <label className="inline-flex items-center gap-2">
          <Checkbox checked={form.landing_customization_enabled ?? false} onChange={(checked) => update('landing_customization_enabled', checked)} />
          <span className="text-cream/80">
            Puede personalizar su página
            <span className="ml-2 text-xs text-cream/50">
              (socios comerciales: puede cargar logo, lema y teléfono público que se muestran en la home a sus referidos)
            </span>
          </span>
        </label>
        <label className="inline-flex items-center gap-2">
          <Checkbox checked={form.team_enabled ?? false} onChange={(checked) => update('team_enabled', checked)} />
          <span className="text-cream/80">
            Habilitar "Mi equipo" (sub-recomendadores)
            <span className="ml-2 text-xs text-cream/50">
              (le muestra "Mi Equipo" en su portal para cargar conserjes/sub-recomendadores. Se puede apagar en cualquier momento sin perder lo ya cargado)
            </span>
          </span>
        </label>
        {form.team_enabled && (
          <label className="inline-flex items-center gap-2 ml-6">
            <Checkbox checked={form.team_pin_required ?? true} onChange={(checked) => update('team_pin_required', checked)} />
            <span className="text-cream/80">
              El equipo opera con PIN
              <span className="ml-2 text-xs text-cream/50">
                (identidad verificada en cada acción, como hoy. Desmarcalo para "modo abierto": cualquiera del equipo
                toma/reasigna/modifica/cancela sin PIN ni blanqueos — pensado para clientes donde no hace falta verificar
                identidad, solo prolijidad interna)
              </span>
            </span>
          </label>
        )}
        {form.is_house && (
          <p className="text-xs text-gold-soft bg-gold/5 border border-gold/15 rounded-md px-3 py-2">
            💡 Las cuentas propias (agencia) nunca generan comisión -- se ignora la comisión base del perfil y el
            ajuste de cada producto automáticamente. Si solo querés cobrar con tarjeta (sin efectivo), dejá
            <strong> "Recomendador permanente"</strong> sin marcar.
          </p>
        )}
      </div>
      </section>
      </div>

      {/* Celular: primero Guardar (ancho completo) y debajo, separadas, las acciones de baja en dos botones iguales.
          Escritorio: las bajas a la izquierda y Guardar a la derecha. */}
      <div className="flex flex-col gap-5 pt-4 border-t border-gold/10 sm:flex-row sm:items-center sm:justify-between">
        <div className="order-2 grid grid-cols-2 gap-3 sm:order-1 sm:flex sm:items-center">
          {onDelete && (
            <button type="button" onClick={onDelete} className="btn-ghost">
              Desactivar
              <span className="hidden sm:inline">recomendador</span>
            </button>
          )}
          {onPermanentDelete && (
            <button type="button" onClick={onPermanentDelete} className="btn-danger">
              Eliminar
              <span className="hidden sm:inline">recomendador</span>
            </button>
          )}
        </div>
        <div className="order-1 flex flex-col gap-2 sm:order-2 sm:flex-row sm:items-center sm:gap-3">
          {dirty && !isNew && <span className="text-xs text-gold-soft text-center sm:text-left">Cambios sin guardar</span>}
          <button type="submit" disabled={saving || emailMismatch} className="btn-primary w-full sm:w-auto disabled:opacity-50">
            {saving ? 'Guardando...' : isNew ? 'Crear recomendador' : 'Guardar cambios'}
          </button>
        </div>
      </div>

      {!isNew && seller && (
        <InvitePortalSection seller={seller} onUpdated={onUpdated} />
      )}
    </form>
  );
}

function Field({ label, hint, required, children }: { label: string; hint?: string; required?: boolean; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="block text-[13px] sm:text-sm font-medium text-cream/80 mb-1">
        {label} {required && <span className="text-gold">*</span>}
      </span>
      {children}
      {hint && <p className="mt-1 text-xs text-cream/40">{hint}</p>}
    </label>
  );
}
