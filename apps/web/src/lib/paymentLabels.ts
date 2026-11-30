// Nombres de los medios de pago en el panel y el portal (lógica pura, testeada en paymentLabels.test.ts).
// Una sola tabla: cuando cada pantalla tenía la suya, algunas mostraban "pix" en crudo.

export const PAYMENT_LABEL: Record<string, string> = {
  mercadopago: 'Tarjeta',
  pix: 'PIX',
  cash: 'Efectivo',
};

export function paymentLabel(method: string): string {
  return PAYMENT_LABEL[method] ?? method;
}

/**
 * Cartel de confirmación antes de liquidar. "Online" es tarjeta Y PIX: las dos se liquidan igual
 * (les pagamos la comisión). Solo aparecen las líneas de lo que está tildado.
 */
export function settlementConfirmText(input: {
  onlineCount: number; onlineArs: number; cashCount: number; cashArs: number;
}): string {
  const ars = (n: number) => `ARS ${Math.round(n).toLocaleString('es-AR')}`;
  const lines = [
    `Liquidar ${input.onlineCount + input.cashCount} venta(s) por un total de ${ars(input.onlineArs + input.cashArs)}?`,
  ];
  if (input.onlineCount > 0) {
    lines.push(`• ${input.onlineCount} online, con tarjeta o PIX (${ars(input.onlineArs)}): marcamos el incentivo como pagado al recomendador.`);
  }
  if (input.cashCount > 0) {
    lines.push(`• ${input.cashCount} en efectivo (${ars(input.cashArs)}): marcamos el neto como rendido por el recomendador.`);
  }
  return lines.join('\n');
}
