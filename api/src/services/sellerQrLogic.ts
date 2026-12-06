// Dirección que lleva el QR de un recomendador. Regla pura (sin base ni config), con tests.
//
// El QR se IMPRIME (flyers, panfletos): lo que codifica no puede dejar de valer nunca. Por eso apunta al CÓDIGO del recomendador
// (`/?ref=CODIGO`), que no se puede cambiar ni reutilizar, y NO a su alias, que el admin puede editar. El alias es para decirlo de
// palabra ("entrá a tangoqr.net/foco.toro"); aun así, el alias viejo sigue valiendo (seller_alias_history).
export function sellerQrUrl(webOrigin: string, code: string): string {
  return `${webOrigin.replace(/\/$/, '')}/?ref=${encodeURIComponent(code)}`;
}
