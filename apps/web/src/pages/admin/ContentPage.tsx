import RotatingSubtitle from '../../components/ui/RotatingSubtitle';
import { useEffect, useState } from 'react';
import { adminApi, AdminApiError, type AboutContent, type TermsContent, type FaqItem, type SellerFaqItem } from '../../lib/adminApi';
import Spinner, { LoadingBlock } from '../../components/Spinner';
import { useTabFromUrl } from '../../lib/useUrlTarget';
import Tabs from '../../components/ui/Tabs';
import { ArrowDown, ArrowUp, CircleHelp, FileText, Plus, Trash2, UserRoundCheck, Users } from 'lucide-react';
import { toast } from '../../lib/toast';

type Tab = 'about' | 'terms' | 'faq' | 'seller-faq';

export default function ContentPage() {
  const [tab, setTab] = useState<Tab>('about');
  useTabFromUrl<Tab>(['about', 'terms', 'faq', 'seller-faq'], setTab);

  return (
    <div className="p-4 md:p-8 max-w-6xl">
      <h1 className="font-display text-[1.65rem] md:text-4xl text-cream">Contenido</h1>
            <RotatingSubtitle
        lines={[
          "Editá las secciones del sitio y del portal de recomendadores.",
          "Los textos de la landing y las preguntas frecuentes se cambian desde acá",
          "Después de editar, mirá cómo quedó con «Ver sitio» antes de avisarle a nadie",
        ]}
      />

      <Tabs
        className="mt-4 md:mt-6"
        value={tab}
        onChange={setTab}
        tabs={[
          { id: 'about', label: 'Nosotros', icon: Users },
          { id: 'terms', label: 'Términos y Condiciones', icon: FileText },
          { id: 'faq', label: 'FAQ Clientes', icon: CircleHelp },
          { id: 'seller-faq', label: 'FAQ Recomendadores', icon: UserRoundCheck },
        ]}
      />

      <div className="mt-4 md:mt-6">
        {tab === 'about' && <AboutEditor />}
        {tab === 'terms' && <TermsEditor />}
        {tab === 'faq' && <FaqEditor />}
        {tab === 'seller-faq' && <SellerFaqEditor />}
      </div>
    </div>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="text-xs uppercase tracking-widest text-cream/50">{label}</span>
      <div className="mt-1">{children}</div>
      {hint && <p className="mt-1 text-xs text-cream/40">{hint}</p>}
    </label>
  );
}

function Saved({ msg }: { msg: string | null }) {
  if (!msg) return null;
  return <p className="text-sm text-gold-soft">{msg}</p>;
}

function ErrorMsg({ msg }: { msg: string | null }) {
  if (!msg) return null;
  return (
    <div role="alert" className="rounded-md border border-bordeaux-light/40 bg-bordeaux-deep/20 p-3 text-sm text-cream/80">{msg}</div>
  );
}

// Aviso de que NADA se traduce solo: cada idioma se escribe acá (antes el panel decía lo contrario y el inglés quedaba viejo).
function TranslationNote() {
  return (
    <p className="rounded-xl border border-amber-300/30 bg-amber-300/5 px-3 py-2 text-sm text-cream/80">
      <strong className="text-amber-200">El sitio no traduce solo.</strong> Cuando cambies el texto en español, actualizá también el inglés y el portugués acá abajo. Si un idioma queda vacío, la página se muestra en español.
    </p>
  );
}

// ─── Nosotros ────────────────────────────────────────────
function AboutEditor() {
  const [form, setForm] = useState<Omit<AboutContent, 'updated_at'> | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    adminApi.settings.getAbout()
      .then((d) => setForm({ title_es: d.title_es, title_en: d.title_en ?? '', title_pt: d.title_pt ?? '', body_es: d.body_es, body_en: d.body_en ?? '', body_pt: d.body_pt ?? '' }))
      .catch((err) => setError((err as AdminApiError).message));
  }, []);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form) return;
    setSaving(true); setError(null); setSaved(null);
    try {
      await adminApi.settings.updateAbout(form);
      setSaved('✓ Guardado.');
      toast('Página "Nosotros" guardada');
      setTimeout(() => setSaved(null), 3000);
    } catch (err) {
      setError((err as AdminApiError).message);
    } finally {
      setSaving(false);
    }
  };

  if (!form) return error ? <ErrorMsg msg={error} /> : <LoadingBlock />;

  return (
    <form onSubmit={save} className="space-y-5 max-w-4xl">
      <Field label="Título">
        <input className="input" value={form.title_es} onChange={(e) => setForm({ ...form, title_es: e.target.value })} />
      </Field>
      <Field label="Texto — separá párrafos con una línea en blanco">
        <textarea className="input min-h-[200px]" value={form.body_es} onChange={(e) => setForm({ ...form, body_es: e.target.value })} />
      </Field>
      <TranslationNote />
      {(['en', 'pt'] as const).map((l) => (
        <div key={l} className="space-y-3 rounded-2xl border border-gold/15 bg-ink-soft/30 p-4">
          <p className="text-[11px] font-medium uppercase tracking-widest text-gold-soft">{l === 'en' ? 'English' : 'Português'}</p>
          <Field label="Título">
            <input className="input" value={form[`title_${l}`]} onChange={(e) => setForm({ ...form, [`title_${l}`]: e.target.value })} />
          </Field>
          <Field label="Texto">
            <textarea className="input min-h-[200px]" value={form[`body_${l}`]} onChange={(e) => setForm({ ...form, [`body_${l}`]: e.target.value })} />
          </Field>
        </div>
      ))}

      <ErrorMsg msg={error} />
      <div className="flex items-center gap-3">
        <button type="submit" disabled={saving} className="btn-primary disabled:opacity-50">
          {saving ? <Spinner size="sm" /> : 'Guardar'}
        </button>
        <Saved msg={saved} />
      </div>
    </form>
  );
}

// ─── Términos y Condiciones ──────────────────────────────
function TermsEditor() {
  const [form, setForm] = useState<Omit<TermsContent, 'updated_at'> | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    adminApi.settings.getTerms()
      .then((d) => setForm({ title_es: d.title_es, title_en: d.title_en ?? '', title_pt: d.title_pt ?? '', body_es: d.body_es, body_en: d.body_en ?? '', body_pt: d.body_pt ?? '' }))
      .catch((err) => setError((err as AdminApiError).message));
  }, []);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form) return;
    setSaving(true); setError(null); setSaved(null);
    try {
      await adminApi.settings.updateTerms(form);
      setSaved('✓ Guardado.');
      toast('Términos y condiciones guardados');
      setTimeout(() => setSaved(null), 3000);
    } catch (err) {
      setError((err as AdminApiError).message);
    } finally {
      setSaving(false);
    }
  };

  if (!form) return error ? <ErrorMsg msg={error} /> : <LoadingBlock />;

  return (
    <form onSubmit={save} className="space-y-5 max-w-4xl">
      <p className="text-sm text-cream/50">
        Se muestra en <strong className="text-cream/70">/terminos-y-condiciones</strong>. Separá párrafos con una línea en blanco; los títulos de sección (ej. "1. OBJETO") van en su propia línea, sin línea en blanco antes del texto que le sigue.
      </p>
      <Field label="Título">
        <input className="input" value={form.title_es} onChange={(e) => setForm({ ...form, title_es: e.target.value })} />
      </Field>
      <Field label="Texto — separá párrafos con una línea en blanco">
        <textarea className="input min-h-[500px] font-mono text-sm" value={form.body_es} onChange={(e) => setForm({ ...form, body_es: e.target.value })} />
      </Field>
      <TranslationNote />
      {(['en', 'pt'] as const).map((l) => (
        <div key={l} className="space-y-3 rounded-2xl border border-gold/15 bg-ink-soft/30 p-4">
          <p className="text-[11px] font-medium uppercase tracking-widest text-gold-soft">{l === 'en' ? 'English' : 'Português'}</p>
          <Field label="Título">
            <input className="input" value={form[`title_${l}`]} onChange={(e) => setForm({ ...form, [`title_${l}`]: e.target.value })} />
          </Field>
          <Field label="Texto">
            <textarea className="input min-h-[500px] font-mono text-sm" value={form[`body_${l}`]} onChange={(e) => setForm({ ...form, [`body_${l}`]: e.target.value })} />
          </Field>
        </div>
      ))}

      <ErrorMsg msg={error} />
      <div className="flex items-center gap-3">
        <button type="submit" disabled={saving} className="btn-primary disabled:opacity-50">
          {saving ? <Spinner size="sm" /> : 'Guardar'}
        </button>
        <Saved msg={saved} />
      </div>
    </form>
  );
}

// ─── Preguntas Frecuentes ────────────────────────────────
const EMPTY_ITEM: FaqItem = { q_es: '', q_en: '', q_pt: '', a_es: '', a_en: '', a_pt: '' };

function FaqEditor() {
  const [items, setItems] = useState<FaqItem[] | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    adminApi.settings.getFaq()
      .then((d) => setItems(d.items))
      .catch((err) => setError((err as AdminApiError).message));
  }, []);

  const update = (i: number, patch: Partial<FaqItem>) => {
    setItems((prev) => prev!.map((it, idx) => (idx === i ? { ...it, ...patch } : it)));
  };
  const add = () => setItems((prev) => [...(prev ?? []), { ...EMPTY_ITEM }]);
  const remove = (i: number) => setItems((prev) => prev!.filter((_, idx) => idx !== i));
  const move = (i: number, dir: -1 | 1) => {
    setItems((prev) => {
      const arr = [...prev!];
      const j = i + dir;
      if (j < 0 || j >= arr.length) return arr;
      [arr[i], arr[j]] = [arr[j], arr[i]];
      return arr;
    });
  };

  const save = async () => {
    if (!items) return;
    setSaving(true); setError(null); setSaved(null);
    try {
      // Descartamos preguntas totalmente vacías.
      const clean = items.filter((it) => it.q_es.trim() || it.q_en.trim() || it.q_pt.trim() || it.a_es.trim() || it.a_en.trim() || it.a_pt.trim());
      const result = await adminApi.settings.updateFaq(clean);
      setItems(result.items);
      setSaved('✓ Guardado.');
      toast('Preguntas frecuentes guardadas');
      setTimeout(() => setSaved(null), 3000);
    } catch (err) {
      setError((err as AdminApiError).message);
    } finally {
      setSaving(false);
    }
  };

  if (!items) return error ? <ErrorMsg msg={error} /> : <LoadingBlock />;

  return (
    <div className="space-y-4">
      <TranslationNote />
      {items.length === 0 && (
        <p className="text-sm text-cream/50">Todavía no hay preguntas. Agregá la primera.</p>
      )}

      {/* Escritorio ancho: las preguntas van de a dos (07/12) para no bajar tanto. */}
      <div className="grid gap-4 xl:grid-cols-2 xl:items-start">
      {items.map((it, i) => (
        <div key={i} className="rounded-2xl border border-gold/15 bg-ink-soft/40 p-4 space-y-3 shadow-md shadow-black/15">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium uppercase tracking-widest text-gold-soft">Pregunta {i + 1}</span>
            <div className="flex items-center gap-1">
              <button type="button" onClick={() => move(i, -1)} disabled={i === 0} className="flex h-8 w-8 items-center justify-center rounded-lg border border-cream/15 text-cream/60 hover:border-gold/45 hover:text-gold active:scale-95 transition disabled:opacity-30 disabled:cursor-not-allowed" aria-label="Subir"><ArrowUp className="h-4 w-4" strokeWidth={2} aria-hidden /></button>
              <button type="button" onClick={() => move(i, 1)} disabled={i === items.length - 1} className="flex h-8 w-8 items-center justify-center rounded-lg border border-cream/15 text-cream/60 hover:border-gold/45 hover:text-gold active:scale-95 transition disabled:opacity-30 disabled:cursor-not-allowed" aria-label="Bajar"><ArrowDown className="h-4 w-4" strokeWidth={2} aria-hidden /></button>
              <button type="button" onClick={() => remove(i)} className="flex h-8 w-8 items-center justify-center rounded-lg border border-red-500/30 text-red-300 hover:bg-red-500/15 active:scale-95 transition" aria-label="Eliminar"><Trash2 className="h-4 w-4" strokeWidth={1.9} aria-hidden /></button>
            </div>
          </div>
          <div className="space-y-3">
            <Field label="Pregunta">
              <input className="input" value={it.q_es} onChange={(e) => update(i, { q_es: e.target.value })} />
            </Field>
            <Field label="Respuesta">
              <textarea className="input min-h-[90px]" value={it.a_es} onChange={(e) => update(i, { a_es: e.target.value })} />
            </Field>
            {(['en', 'pt'] as const).map((l) => (
              <div key={l} className="space-y-3 rounded-xl border border-gold/10 bg-ink/30 p-3">
                <p className="text-[11px] font-medium uppercase tracking-widest text-gold-soft/80">{l === 'en' ? 'English' : 'Português'}{!(it[`q_${l}`].trim() && it[`a_${l}`].trim()) && <span className="ml-2 normal-case tracking-normal text-amber-300">incompleto: se muestra en español</span>}</p>
                <Field label="Pregunta">
                  <input className="input" value={it[`q_${l}`]} onChange={(e) => update(i, { [`q_${l}`]: e.target.value })} />
                </Field>
                <Field label="Respuesta">
                  <textarea className="input min-h-[90px]" value={it[`a_${l}`]} onChange={(e) => update(i, { [`a_${l}`]: e.target.value })} />
                </Field>
              </div>
            ))}
          </div>
        </div>
      ))}
      </div>

      <button type="button" onClick={add} className="btn-ghost"><Plus className="h-4 w-4" strokeWidth={2.2} aria-hidden /> Agregar pregunta</button>

      <ErrorMsg msg={error} />
      <div className="flex items-center gap-3 pt-2">
        <button type="button" onClick={save} disabled={saving} className="btn-primary disabled:opacity-50">
          {saving ? <Spinner size="sm" /> : 'Guardar'}
        </button>
        <Saved msg={saved} />
      </div>
    </div>
  );
}

// ─── FAQ Vendedores ──────────────────────────────────────────
// Solo español. Se muestran en /seller/ayuda del portal del vendedor.
const EMPTY_SELLER_ITEM: SellerFaqItem = { q_es: '', a_es: '' };

function SellerFaqEditor() {
  const [items, setItems] = useState<SellerFaqItem[] | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    adminApi.settings.getSellerFaq()
      .then((d) => setItems(d.items))
      .catch((err) => setError((err as AdminApiError).message));
  }, []);

  const update = (i: number, patch: Partial<SellerFaqItem>) =>
    setItems((prev) => prev!.map((it, idx) => (idx === i ? { ...it, ...patch } : it)));
  const add = () => setItems((prev) => [...(prev ?? []), { ...EMPTY_SELLER_ITEM }]);
  const remove = (i: number) => setItems((prev) => prev!.filter((_, idx) => idx !== i));
  const move = (i: number, dir: -1 | 1) => {
    setItems((prev) => {
      const arr = [...prev!];
      const j = i + dir;
      if (j < 0 || j >= arr.length) return arr;
      [arr[i], arr[j]] = [arr[j], arr[i]];
      return arr;
    });
  };

  const save = async () => {
    if (!items) return;
    setSaving(true); setError(null); setSaved(null);
    try {
      const clean = items.filter((it) => it.q_es.trim() || it.a_es.trim());
      const result = await adminApi.settings.updateSellerFaq(clean);
      setItems(result.items);
      setSaved('✓ Guardado.');
      toast('Ayuda del portal de recomendadores guardada');
      setTimeout(() => setSaved(null), 3000);
    } catch (err) {
      setError((err as AdminApiError).message);
    } finally {
      setSaving(false);
    }
  };

  if (!items) return error ? <ErrorMsg msg={error} /> : <LoadingBlock />;

  return (
    <div className="space-y-4">
      <p className="text-sm text-cream/50">
        Estas preguntas aparecen en <strong className="text-cream/70">/seller/ayuda</strong> del portal de recomendadores. Solo español.
      </p>

      {items.length === 0 && (
        <p className="text-sm text-cream/50">Todavía no hay preguntas. Agregá la primera.</p>
      )}

      {/* Escritorio ancho: las preguntas van de a dos (07/12) para no bajar tanto. */}
      <div className="grid gap-4 xl:grid-cols-2 xl:items-start">
      {items.map((it, i) => (
        <div key={i} className="rounded-2xl border border-gold/15 bg-ink-soft/40 p-4 space-y-3 shadow-md shadow-black/15">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium uppercase tracking-widest text-gold-soft">Pregunta {i + 1}</span>
            <div className="flex items-center gap-1">
              <button type="button" onClick={() => move(i, -1)} disabled={i === 0} className="flex h-8 w-8 items-center justify-center rounded-lg border border-cream/15 text-cream/60 hover:border-gold/45 hover:text-gold active:scale-95 transition disabled:opacity-30 disabled:cursor-not-allowed" aria-label="Subir"><ArrowUp className="h-4 w-4" strokeWidth={2} aria-hidden /></button>
              <button type="button" onClick={() => move(i, 1)} disabled={i === items.length - 1} className="flex h-8 w-8 items-center justify-center rounded-lg border border-cream/15 text-cream/60 hover:border-gold/45 hover:text-gold active:scale-95 transition disabled:opacity-30 disabled:cursor-not-allowed" aria-label="Bajar"><ArrowDown className="h-4 w-4" strokeWidth={2} aria-hidden /></button>
              <button type="button" onClick={() => remove(i)} className="flex h-8 w-8 items-center justify-center rounded-lg border border-red-500/30 text-red-300 hover:bg-red-500/15 active:scale-95 transition" aria-label="Eliminar"><Trash2 className="h-4 w-4" strokeWidth={1.9} aria-hidden /></button>
            </div>
          </div>
          <Field label="Pregunta">
            <input className="input" value={it.q_es} onChange={(e) => update(i, { q_es: e.target.value })} />
          </Field>
          <Field label="Respuesta">
            <textarea className="input min-h-[90px]" value={it.a_es} onChange={(e) => update(i, { a_es: e.target.value })} />
          </Field>
        </div>
      ))}
      </div>

      <button type="button" onClick={add} className="btn-ghost"><Plus className="h-4 w-4" strokeWidth={2.2} aria-hidden /> Agregar pregunta</button>

      <ErrorMsg msg={error} />
      <div className="flex items-center gap-3 pt-2">
        <button type="button" onClick={save} disabled={saving} className="btn-primary disabled:opacity-50">
          {saving ? <Spinner size="sm" /> : 'Guardar'}
        </button>
        <Saved msg={saved} />
      </div>
    </div>
  );
}
