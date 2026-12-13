// Texto de presencia del recomendador en el panel del admin ("En línea", "Hace 5 min", "Ayer 20:10"…).
// "En línea" = tiene el portal abierto ahora (lo dice el servidor). Si no, se muestra su última conexión
// (sellers.last_seen_at, migr. 080), en hora de Buenos Aires. Sin dato: nunca entró desde que se registra (12/12/2026).

export interface Presence {
  online: boolean;
  /** Corto, para la lista y la ficha. */
  label: string;
  /** Fecha y hora completas, para el tooltip. */
  title: string;
}

const BA_OFFSET_MS = 3 * 3_600_000; // Buenos Aires es UTC−3 fijo (sin horario de verano).

function baParts(ms: number) {
  const d = new Date(ms - BA_OFFSET_MS);
  return {
    day: d.toISOString().slice(0, 10),
    hm: d.toISOString().slice(11, 16),
    dmy: `${d.getUTCDate()}/${d.getUTCMonth() + 1}/${d.getUTCFullYear()}`,
  };
}

export function sellerPresence(online: boolean | undefined, lastSeenAt: string | null | undefined, now: Date = new Date()): Presence {
  if (online) return { online: true, label: 'En línea', title: 'Tiene el portal abierto ahora' };
  if (!lastSeenAt) return { online: false, label: 'Sin conexiones', title: 'No entró al portal desde que se registran las conexiones (12/12/2026)' };

  const seen = Date.parse(lastSeenAt);
  const nowMs = now.getTime();
  const s = baParts(seen);
  const title = `Última conexión: ${s.dmy} ${s.hm}`;
  const mins = Math.floor((nowMs - seen) / 60_000);
  if (mins < 1) return { online: false, label: 'Hace instantes', title };
  if (mins < 60) return { online: false, label: `Hace ${mins} min`, title };

  const today = baParts(nowMs).day;
  const yesterday = baParts(nowMs - 86_400_000).day;
  if (s.day === today) return { online: false, label: `Hoy ${s.hm}`, title };
  if (s.day === yesterday) return { online: false, label: `Ayer ${s.hm}`, title };
  const days = Math.round((Date.parse(today) - Date.parse(s.day)) / 86_400_000);
  if (days < 7) return { online: false, label: `Hace ${days} días`, title };
  return { online: false, label: s.dmy, title };
}
