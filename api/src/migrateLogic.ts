// Lógica pura del migrador (sin DB) para poder testearla.
//
// Por qué existe `expected`: en las bases remotas (Supabase develop y prod) el agente solo puede
// aplicar exactamente la lista de migraciones que el dev confirmó. Si al momento de correr aparece
// otra pendiente (alguien agregó una, o prod quedó atrasada), se aborta en vez de aplicar de más.

export type MigrationPlan =
  | { ok: true; pending: string[] }
  | { ok: false; pending: string[]; error: string };

export function planMigrations(
  files: string[],
  applied: Set<string>,
  expected?: string[],
): MigrationPlan {
  const pending = files.filter((f) => f.endsWith('.sql')).sort().filter((f) => !applied.has(f));
  if (expected === undefined) return { ok: true, pending };

  const want = [...new Set(expected.map((f) => f.trim()).filter(Boolean))].sort();
  const sobran = pending.filter((f) => !want.includes(f));
  const faltan = want.filter((f) => !pending.includes(f));
  if (sobran.length === 0 && faltan.length === 0) return { ok: true, pending };

  const partes: string[] = [];
  if (sobran.length) partes.push(`pendientes que no confirmaste: ${sobran.join(', ')}`);
  if (faltan.length) partes.push(`confirmadas que no están pendientes (¿ya aplicadas o mal escritas?): ${faltan.join(', ')}`);
  return { ok: false, pending, error: `La lista confirmada no coincide con lo pendiente. ${partes.join('; ')}` };
}

// Saca solo el host de una URL de Postgres para mostrarlo en pantalla, sin usuario ni contraseña.
export function describeDbHost(url: string): string {
  try {
    return new URL(url).hostname || '(sin host)';
  } catch {
    return '(URL inválida)';
  }
}
