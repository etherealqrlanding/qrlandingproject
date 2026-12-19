import { useEffect, useRef, useState } from 'react';
import { useSellerAuth } from '../../hooks/useSellerAuth';
import { sellerApi } from '../../lib/sellerApi';
import ShareButton from '../../components/ShareButton';
import { buildAliasUrl, buildShareUrl } from '../../lib/shareLinks';
import { sellerKindLabel } from '../../lib/sellerKinds';
import StatCard from '../../components/seller/StatCard';
import IconBox from '../../components/ui/IconBox';
import { BadgeCheck, Check, CircleDollarSign, Copy, Download, HandCoins, Hourglass, ReceiptText, Sparkles, UserRound } from 'lucide-react';
import { splitAccountName } from '../../lib/accountName';

function fmt(ars: number) {
  return `ARS ${Math.round(ars).toLocaleString('es-AR')}`;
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

export default function SellerDashboard() {
  const { me } = useSellerAuth();
  const [qrUrl, setQrUrl] = useState<string | null>(null);
  const [qrError, setQrError] = useState(false);
  const qrObjectUrl = useRef<string | null>(null);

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

  // Comisión BASE de tu perfil -- la efectiva de una venta puntual puede variar según
  // el servicio (ver el catálogo, que muestra el % vigente antes de reservar).
  const baseCommissionRate = `${Number(me.base_commission_percent).toFixed(1)}%`;
  const pending = me.commission_pending_ars;
  const earned = me.commission_earned_ars;
  const paid = me.commission_paid_ars;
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
          <span className="rounded-full border border-gold/30 bg-gold/10 px-2.5 py-1 text-gold-soft">
            Incentivo base (online) <b className="font-semibold text-gold">{baseCommissionRate}</b>
          </span>
          <span className="rounded-full border border-cream/15 bg-cream/[0.03] px-2.5 py-1 text-cream/60">
            Alias <span className="font-mono text-gold-soft">{me.alias}</span>
          </span>
        </div>
      </header>

      {/* Stats */}
      <section className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 md:gap-3 mb-4 md:mb-7">
        <StatCard icon={ReceiptText} label="Ventas" value={String(me.orders_paid)} sub="órdenes cobradas" />
        <StatCard icon={CircleDollarSign} label="Facturación" value={fmt(me.revenue_paid_ars)} sub="ventas con tarjeta o PIX" />
        <StatCard icon={Sparkles} label="Incentivo ganado" value={fmt(earned)} sub="según tu perfil y cada servicio" />
        <StatCard icon={BadgeCheck} label="Ya cobrado" value={fmt(paid)} sub="liquidado a tu cuenta" />
        <StatCard icon={Hourglass} label="Pendiente (online)" value={fmt(pending)} sub={pending > 0 ? 'a cobrar del operador' : 'al día'} />
        <StatCard icon={HandCoins} label="Neto a rendir" value={fmt(netToSettle)} sub={netToSettle > 0 ? 'de ventas en efectivo' : 'al día'} />
      </section>

      {pending > 0 && (
        <div className="flex gap-3 rounded-2xl border border-gold/25 bg-gold/5 p-3.5 md:p-4 text-sm text-cream/80 mb-3 md:mb-4">
          <IconBox icon={Hourglass} size="sm" />
          <div className="min-w-0">
            <p className="font-medium text-gold mb-0.5">Tenés incentivo por recomendación pendiente de liquidación</p>
            <p className="text-xs md:text-sm">
              {fmt(pending)} (ventas con tarjeta o PIX) no te fue transferido aún. Cuando el equipo procese el pago lo verás en <strong>Liquidaciones</strong>.
            </p>
          </div>
        </div>
      )}

      {netToSettle > 0 && (
        <div className="flex gap-3 rounded-2xl border border-emerald-500/25 bg-emerald-500/5 p-3.5 md:p-4 text-sm text-cream/80 mb-3 md:mb-4">
          <IconBox icon={HandCoins} size="sm" tone="emerald" />
          <div className="min-w-0">
            <p className="font-medium text-emerald-400 mb-0.5">Tenés neto pendiente de rendir</p>
            <p className="text-xs md:text-sm">
              Por tus ventas en <strong>efectivo</strong> nos tenés que rendir el neto: <strong>{fmt(netToSettle)}</strong>. El monto que le cobrás al pasajero lo definís vos.
            </p>
          </div>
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
            <InfoRow label="Incentivo base (online)"><span className="text-gold">{baseCommissionRate}</span></InfoRow>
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
