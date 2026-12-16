import { useState } from 'react';
import { adminApi } from '../../lib/adminApi';
import ConfirmDialog from '../ConfirmDialog';
import { confirmDialog } from '../../lib/dialogs';
import { toast } from '../../lib/toast';

/**
 * Borrado definitivo de una o varias órdenes (solo admin), para la lista de Órdenes y para el Archivo.
 * Pide un motivo y escribir BORRAR; si el servidor exige más (dinero online sin devolver, venta ya saldada) pregunta de a una y
 * reintenta. Todo o nada: si una está bloqueada no se borra ninguna. Ver `orderDeleteLogic.ts` en la API.
 */
export default function PurgeOrdersDialog({ open, publicIds, onClose, onDone, onError }: Readonly<{
  open: boolean;
  publicIds: string[];
  onClose: () => void;
  /** Se borraron: quien lo usa recarga su lista. */
  onDone: () => void;
  onError: (message: string) => void;
}>) {
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  async function run() {
    setBusy(true);
    let withoutRefund = false;
    let confirmSettled = false;
    try {
      for (;;) {
        try {
          const r = await adminApi.orders.bulkDeletePermanently(publicIds, note.trim(), withoutRefund, confirmSettled);
          toast(r.deleted === 1 ? 'Orden borrada definitivamente' : `${r.deleted} órdenes borradas definitivamente`, {
            detail: 'Ya no existen en el panel ni en el portal del recomendador. Quedó anotado quién las borró y por qué.',
          });
          setNote('');
          onClose();
          onDone();
          return;
        } catch (err) {
          const e = err as { message: string; details?: { code?: string } };
          const code = e.details?.code;
          const needsRefundOk = code === 'REFUND_REQUIRED' && !withoutRefund;
          const needsSettledOk = code === 'SETTLED_CONFIRM_REQUIRED' && !confirmSettled;
          if (!needsRefundOk && !needsSettledOk) { onClose(); onError(e.message); return; }
          const question = needsRefundOk
            ? '¿Confirmás que el dinero YA se devolvió por fuera del sistema (o que nunca hubo un cobro real)? Se borran igual.'
            : '¿Borrarlas igual? Después hay que ajustar las cuentas con el recomendador a mano.';
          if (!await confirmDialog(`${e.message}\n\n${question}`, { title: 'Confirmación requerida', confirmLabel: 'Sí, borrar igual', danger: true })) { onClose(); return; }
          if (needsRefundOk) withoutRefund = true; else confirmSettled = true;
        }
      }
    } finally {
      setBusy(false);
    }
  }

  const n = publicIds.length;
  return (
    <ConfirmDialog
      open={open}
      title="Borrar definitivamente"
      message={
        <>
          <p>Vas a borrar <strong className="text-cream">{n} {n === 1 ? 'orden' : 'órdenes'}</strong> de la base. No se puede deshacer ni restaurar: desaparecen también del portal del recomendador y de sus liquidaciones. Si solo querés sacarlas de la vista, archivalas.</p>
          <label className="mt-3 block text-xs text-cream/60" htmlFor="purge-orders-note">Motivo (queda anotado)</label>
          <input
            id="purge-orders-note" type="text" value={note} onChange={(e) => setNote(e.target.value)} maxLength={200}
            placeholder="Ej: órdenes de prueba de los primeros clientes" className="input mt-1 w-full text-sm"
          />
        </>
      }
      confirmLabel="Borrar para siempre"
      requireText="BORRAR"
      confirmDisabled={note.trim().length < 5}
      loading={busy}
      onConfirm={run}
      onCancel={onClose}
    />
  );
}
