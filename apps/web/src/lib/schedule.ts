// Horarios de la casa para "Info de la casa": SOLO la hora de la cena y la del show, una línea por tipo de
// servicio (con cena / solo show). Las ventanas de traslado (pickup) NO van acá: se ven en cada servicio
// (pedido del 14/12). Salen de los campos estructurados de la casa (ver GeneralSection.tsx), sin texto libre.
//
// Con cena, el show empieza a la misma hora que el "solo show" de la casa (mismo criterio que
// `resolveOptionSchedule` en la API), así que se suma sin cargarlo dos veces; si el texto de la cena ya
// menciona el show (ej. "Cena desde 20:00. Show desde 22:00."), no se repite.
interface HouseSchedule {
  dinner_show_time_es: string | null;
  show_only_time_es: string | null;
}

export interface ScheduleLine {
  kind: 'dinner' | 'show_only';
  text: string;
}

export function buildHouseScheduleLines(product: HouseSchedule): ScheduleLine[] {
  const lines: ScheduleLine[] = [];
  const dinner = product.dinner_show_time_es?.trim() || '';
  const show = product.show_only_time_es?.trim() || '';
  if (dinner) {
    lines.push({ kind: 'dinner', text: show && !/show/i.test(dinner) ? `${dinner} · ${show}` : dinner });
  }
  if (show) lines.push({ kind: 'show_only', text: show });
  return lines;
}

// Versión en una sola línea para las pantallas del recomendador.
export function buildHouseScheduleSummary(product: HouseSchedule): string | null {
  const lines = buildHouseScheduleLines(product);
  if (lines.length === 0) return null;
  if (lines.length === 1) return lines[0].text;
  return `Con cena: ${lines[0].text} · Solo show: ${lines[1].text}`;
}
