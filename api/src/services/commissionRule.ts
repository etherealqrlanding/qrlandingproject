// Regla pura del % de comisión, sin base ni config, para poder testearla (commissionRule.test.ts).
// La lectura de la base y de los settings vive en commission.ts.

export const clampPercent = (n: number): number => Math.max(0, Math.min(100, Math.round(n * 100) / 100));

/**
 * Regla PURA del % de comisión (con tests en commissionRule.test.ts): base del perfil (10 si el
 * perfil no tiene base configurada) + ajuste del tier, salvo que haya un override para ese
 * (tier, perfil): el override REEMPLAZA al ajuste del tier, no se suma. Un override de 0 también
 * reemplaza (anula el ajuste). El resultado se acota a 0–100.
 */
export function effectiveCommissionPercent(
  base: number | undefined,
  tierAdjustment: number | null | undefined,
  overrideAdjustment: number | null | undefined,
): number {
  const adjustment = overrideAdjustment ?? tierAdjustment ?? 0;
  return clampPercent((base ?? 10) + adjustment);
}
