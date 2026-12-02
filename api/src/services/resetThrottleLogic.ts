// Freno por casilla para el "olvidé mi contraseña": además del límite por IP (authLimiter), una misma dirección no
// recibe más de un mail de reset por ventana. Evita que alguien llene la bandeja de otra persona (o gaste el cupo de
// mails) repitiendo el pedido. Puro: el reloj entra por parámetro para poder probarlo.
export function createResetThrottle(windowMs = 60_000, maxEntries = 5_000) {
  const last = new Map<string, number>();
  return {
    /** true si corresponde enviar ahora (y lo anota); false si ya se mandó uno hace menos de la ventana. */
    allow(email: string, now: number = Date.now()): boolean {
      const key = email.trim().toLowerCase();
      const prev = last.get(key);
      if (prev !== undefined && now - prev < windowMs) return false;
      if (last.size >= maxEntries) {
        for (const [k, t] of last) if (now - t >= windowMs) last.delete(k);
        if (last.size >= maxEntries) last.clear();
      }
      last.set(key, now);
      return true;
    },
  };
}
