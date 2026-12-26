import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useSellerAuth } from '../../hooks/useSellerAuth';
import { sellerApi, type SellerApiError, type SellerMonthSummary } from '../../lib/sellerApi';
import ShareButton from '../../components/ShareButton';
import { buildAliasUrl, buildShareUrl } from '../../lib/shareLinks';
import { sellerKindLabel } from '../../lib/sellerKinds';
import StatCard from '../../components/seller/StatCard';
import QrScansCard from '../../components/seller/QrScansCard';
import IconBox from '../../components/ui/IconBox';
import { ArrowRight, BadgeCheck, Check, Copy, Download, HandCoins, Sparkles, TrendingUp, UserRound, Users } from 'lucide-react';
import { compareGain, monthName, reservas, showsCash } from '../../lib/sellerSummary';
import { splitAccountName } from '../../lib/accountName';
import { ars } from '../../lib/formato';

function fmt(n: number) {
  return `${ars(n)}`;
}

function QrImage({ url, error, code }: { url: string | null; error: boolean; code: string }) {
  if (error) {
    return (
      <div className="w-36 h-36 flex flex-col items-center justify-center gap-2 bg-gray-50 rounded">
        <span className="text-2xl">⚠️</span>
        <p className="text-[10px] text-gray-500 text-center px-2 leading-tight">
          No se pudo cargar el QR. Verificá la conexión.
        </p>
      </div>
    );
  }
  if (url) {
    return <img src={url} alt={`QR código ${code}`} className="w-36 h-36 block" />;
  }
  return <div className="w-36 h-36 bg-gray-100 animate-pulse rounded" />;
}

function CopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  const handleCopy = () => {
    navigator.clipboard.writeText(text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  };
  return (
    <button
      type="button"
      onClick={handleCopy}
      className="btn-ghost !px-3 !py-2 text-xs"
    >
      {copied ? <><Check className="h-3.5 w-3.5 text-emerald-300" strokeWidth={2.2} aria-hidden /> Copiado</> : <><Copy className="h-3.5 w-3.5" strokeWidth={1.9} aria-hidden /> {label}</>}
    </button>
  );
}

/** "¿Cómo me está yendo?": la ganancia del mes, sin deudas ni liquidaciones (eso vive en Mi cuenta). */
function MonthOverview({ s, isPermanent }: Readonly<{ s: SellerMonthSummary; isPermanent: boolean }>) {
  const { current: c, previous: p } = s;
  const month = monthName(s.month);
  const cmp = compareGain(c.gain_ars, p.gain_ars, s.previous_month);
  // También si la cuenta dejó de tener efectivo este mes: si no, las partes no sumarían el total.
  const cash = showsCash(isPermanent, c.assisted_orders);
  return (
    <section className="mb-4 md:mb-7 space-y-2.5 md:space-y-3">
      <div className="rounded-2xl border border-gold/40 bg-gradient-to-br from-gold/[0.09] via-ink-soft/60 to-ink-soft/30 p-4 md:p-6 sm:flex sm:items-center sm:justify-between sm:gap-6">
        <div className="min-w-0">
          <p className="text-[11px] font-medium uppercase tracking-wider text-cream/60">Tu ganancia de {month}</p>
          <p className="mt-1 font-display text-4xl md:text-5xl text-gold leading-tight break-words">{fmt(c.gain_ars)}</p>
          <p className="mt-1 text-xs md:text-sm text-cream/55">
            Incentivos por recomendación{cash && ' + ganancia estimada en reservas asistidas'}
          </p>
        </div>
        {cmp && (
          <div className="mt-4 sm:mt-0 sm:w-64 sm:shrink-0 sm:text-right">
            {cmp.badge && (
              <span className="mb-2.5 inline-flex items-center rounded-full border border-emerald-400/35 bg-emerald-400/10 px-3 py-1 text-xs md:text-sm text-emerald-300">▲ {cmp.badge}</span>
            )}
            <div className="h-1.5 overflow-hidden rounded-full bg-cream/10" aria-hidden>
              <div className="h-full rounded-full bg-gradient-to-r from-gold/70 to-gold-soft" style={{ width: `${cmp.progress}%` }} />
            </div>
            <p className="mt-2 text-xs text-cream/60">{cmp.text}</p>
          </div>
        )}
      </div>

      {cash && (
        <div className="grid sm:grid-cols-2 gap-2.5 md:gap-3">
          <StatCard alwaysSub icon={Sparkles} label="Incentivos por recomendación" value={fmt(c.incentives_ars)} sub={`${reservas(c.online_orders)} ${c.online_orders === 1 ? 'pagada' : 'pagadas'} online`} />
          <StatCard alwaysSub icon={HandCoins} label="Ganancia estimada en reservas asistidas" value={fmt(c.assisted_gain_ars)} sub={`${reservas(c.assisted_orders)} en efectivo · Calculada sobre el precio sugerido`} />
        </div>
      )}

      <div className={`grid grid-cols-2 gap-2.5 md:gap-3 ${cash && p.gain_ars > 0 ? 'sm:grid-cols-3' : ''}`}>
        <StatCard alwaysSub icon={BadgeCheck} label="Reservas confirmadas" value={String(c.confirmed_orders)} sub={`en ${month}`} />
        <StatCard alwaysSub icon={Users} label="Pasajeros que recomendaste" value={String(c.people)} sub="van a un show gracias a vos" />
        {cash && p.gain_ars > 0 && (
          <div className="hidden sm:block">
            <StatCard icon={TrendingUp} label={monthName(s.previous_month)} value={fmt(p.gain_ars)} sub="tu ganancia del mes anterior" />
          </div>
        )}
      </div>
    </section>
  );
}

export default function SellerDashboard() {
  const { me } = useSellerAuth();
  const [qrUrl, setQrUrl] = useState<string | null>(null);
  const [qrError, setQrError] = useState(false);
  const qrObjectUrl = useRef<string | null>(null);
  const [summary, setSummary] = useState<SellerMonthSummary | null>(null);
  const [summaryError, setSummaryError] = useState<string | null>(null);

  // `me` se vuelve a pedir con cada aviso (venta, cobro, liquidación): el resumen se actualiza junto con él.
  useEffect(() => {
    if (!me) return undefined;
    let cancelled = false;
    sellerApi.monthSummary()
      .then((s) => { if (!cancelled) { setSummary(s); setSummaryError(null); } })
      .catch((err) => { if (!cancelled) setSummaryError((err as SellerApiError).message); });
    return () => { cancelled = true; };
  }, [me]);

  useEffect(() => {
    if (!me) return;
    let cancelled = false;
    setQrUrl(null);
    setQrError(false);
    (async () => {
      try {
        const blob = await sellerApi.qrBlob(400);
        if (cancelled) return;
        const url = URL.createObjectURL(blob);
        qrObjectUrl.current = url;
        setQrUrl(url);
      } catch {
        if (!cancelled) setQrError(true);
      }
    })();
    return () => { cancelled = true; };
  }, [me]);

  // Limpiar blob URL al desmontar
  useEffect(() => {
    return () => {
      if (qrObjectUrl.current) URL.revokeObjectURL(qrObjectUrl.current);
    };
  }, []);

  if (!me) return null;

  const netToSettle = me.net_pending_settlement_ars ?? 0;
  const refLink = buildAliasUrl(me.alias);
  const showsLink = buildShareUrl('/shows', me.alias);

  const handleDownloadQr = async () => {
    try {
      const blob = await sellerApi.qrBlob(1024);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `qr-${me.alias}.png`;
      a.click();
      URL.revokeObjectURL(url);
    } catch { /* ignore */ }
  };

  return (
    <div className="p-4 md:p-8 max-w-5xl">
      <header className="mb-4 md:mb-7">
        {/* El nombre completo de la cuenta (antes solo la primera palabra: "Hola, Hotel"): el lugar grande y, si lo
            tiene, el sector después del guion más chico, para que sepa de un vistazo con qué cuenta entró. */}
        <h1 className="font-display text-[1.65rem] md:text-4xl text-cream leading-tight">
          Hola, {splitAccountName(me.name).main}
        </h1>
        {splitAccountName(me.name).detail && (
          <p className="mt-0.5 font-display text-lg md:text-2xl text-gold-soft leading-tight">{splitAccountName(me.name).detail}</p>
        )}
        <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
          <span className="rounded-full border border-cream/15 bg-cream/[0.03] px-2.5 py-1 text-cream/60">
            Alias <span className="font-mono text-gold-soft">{me.alias}</span>
          </span>
        </div>
      </header>

      {summaryError && !summary && (
        <div role="alert" className="mb-4 rounded-xl border border-bordeaux-light/40 bg-bordeaux-deep/20 p-3 text-sm text-cream/90">{summaryError}</div>
      )}
      {summary
        ? <MonthOverview s={summary} isPermanent={me.is_permanent} />
        : !summaryError && <div className="mb-4 md:mb-7 h-72 rounded-2xl bg-ink-soft/50 animate-pulse" />}

      <QrScansCard refresh={me} />

      {netToSettle > 0 && (
        <div className="flex flex-wrap sm:flex-nowrap items-start sm:items-center gap-3 rounded-2xl border border-emerald-500/25 bg-emerald-500/5 p-3.5 md:p-4 text-sm text-cream/80 mb-3 md:mb-4">
          <IconBox icon={HandCoins} size="sm" tone="emerald" />
          <div className="min-w-0 flex-1">
            <p className="font-medium text-emerald-400 mb-0.5">Tenés neto pendiente de rendir</p>
            <p className="text-xs md:text-sm">
              Por tus ventas en <strong>efectivo</strong> nos tenés que rendir el neto: <strong>{fmt(netToSettle)}</strong>. El monto que le cobrás al pasajero lo definís vos.
            </p>
          </div>
          <Link to="/seller/mi-cuenta" className="basis-full pl-11 sm:basis-auto sm:pl-0 inline-flex shrink-0 items-center gap-1.5 text-sm font-medium text-emerald-400 hover:text-emerald-300">
            Ver Mi cuenta <ArrowRight className="h-4 w-4" strokeWidth={2} aria-hidden />
          </Link>
        </div>
      )}

      {/* Tarjeta de vendedor + QR */}
      <section className="mt-4 md:mt-7 rounded-2xl border border-gold/20 bg-ink-soft/40 overflow-hidden">
        <div className="flex items-center gap-2.5 px-4 py-3 border-b border-gold/10">
          <IconBox icon={UserRound} size="sm" />
          <p className="text-xs font-medium uppercase tracking-widest text-gold-soft">Tu perfil de recomendador</p>
        </div>

        <div className="grid md:grid-cols-[1fr_auto] gap-0">
          {/* Info — segundo en mobile, primero en desktop */}
          <div className="p-4 space-y-2.5 min-w-0 overflow-hidden order-2 md:order-1 border-t md:border-t-0 md:border-r border-gold/10">
            <InfoRow label="Nombre">{me.name}</InfoRow>
            <InfoRow label="Código">
              <span className="font-mono text-gold-soft">{me.alias}</span>
            </InfoRow>
            {me.kind && <InfoRow label="Perfil">{sellerKindLabel(me.kind)}</InfoRow>}
            {me.contact_email && <InfoRow label="Email">{me.contact_email}</InfoRow>}
            {me.contact_phone && <InfoRow label="Teléfono">{me.contact_phone}</InfoRow>}

            {/* Links para compartir */}
            <div className="pt-2 border-t border-gold/10 space-y-3">
              <div>
                <p className="text-xs text-cream/40 mb-1.5">Tu link de referido</p>
                <div className="flex items-center gap-2 rounded-xl border border-gold/15 bg-ink/40 px-3 py-2 min-w-0 overflow-hidden">
                  <span className="text-xs text-cream/60 font-mono truncate min-w-0 flex-1">{refLink}</span>
                  <ShareButton
                    url={refLink}
                    title="Tango QR"
                    waMessage={`Hola! Te paso el link para reservar la experiencia: ${refLink}`}
                    label="Compartir"
                  />
                </div>
              </div>
              <div>
                <p className="text-xs text-cream/40 mb-1.5">Catálogo completo de shows</p>
                <div className="flex items-center gap-2 rounded-xl border border-gold/15 bg-ink/40 px-3 py-2 min-w-0 overflow-hidden">
                  <span className="text-xs text-cream/60 font-mono truncate min-w-0 flex-1">{showsLink}</span>
                  <ShareButton
                    url={showsLink}
                    title="Shows de Tango"
                    waMessage={`Hola! Mirá todos los shows de tango de Buenos Aires: ${showsLink}`}
                    label="Compartir"
                  />
                </div>
              </div>
            </div>
          </div>

          {/* QR — primero en mobile, segundo en desktop */}
          <div className="p-4 flex flex-col items-center gap-3 order-1 md:order-2">
            <p className="self-start text-xs uppercase tracking-widest text-cream/40">Tu QR</p>
            <div className="rounded-2xl border border-gold/20 bg-white p-2 shadow-lg shadow-black/30">
              <QrImage url={qrUrl} error={qrError} code={me.alias} />
            </div>
            <div className="flex gap-2 w-full">
              <button
                type="button"
                onClick={handleDownloadQr}
                disabled={!qrUrl}
                className="btn-ghost flex-1 !px-3 !py-2 text-xs"
              >
                <Download className="h-3.5 w-3.5" strokeWidth={2} aria-hidden /> Descargar QR
              </button>
              <CopyButton text={refLink} label="Copiar link" />
            </div>
            <p className="text-[10px] text-cream/25 text-center">
              Imprimí el QR o mostralo en pantalla
            </p>
          </div>
        </div>
      </section>
    </div>
  );
}

function InfoRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-2 text-sm">
      <span className="text-cream/45 shrink-0">{label}</span>
      <span className="text-cream/90 text-right min-w-0 break-all">{children}</span>
    </div>
  );
}
