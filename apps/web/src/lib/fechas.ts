// "Hoy" para el negocio es el día de Buenos Aires (UTC−3 fijo), esté donde esté quien mira. Antes se
// usaba la fecha en UTC: después de las 21 h la app creía que ya era mañana.
export function hoyBuenosAires(now: Date = new Date()): string {
  return new Date(now.getTime() - 3 * 3_600_000).toISOString().slice(0, 10);
}

export function sumarDias(dia: string, dias: number): string {
  return new Date(Date.parse(`${dia}T00:00:00Z`) + dias * 86_400_000).toISOString().slice(0, 10);
}

export function sumarMeses(dia: string, meses: number): string {
  const d = new Date(`${dia}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + meses);
  return d.toISOString().slice(0, 10);
}
