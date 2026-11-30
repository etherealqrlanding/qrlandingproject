// Lógica pura: ¿la casa y el tier operan en esta fecha?
//
// Un día está abierto solo si está en los días de la CASA (products.available_days, migr. 037)
// Y en los del TIER (product_options.available_days). El calendario público ya lo resolvía así,
// pero el checkout, el portal del vendedor y la reprogramación miraban solo los del tier: si la
// casa cerraba los lunes y el tier no, se podía vender o mover una reserva a un lunes.
// Un arreglo vacío se toma como "sin restricción" (mismo criterio que ya tenía el checkout).

/** Día ISO de la semana (1 = lunes … 7 = domingo) de una fecha 'YYYY-MM-DD'. */
export function isoDayOfWeek(serviceDate: string): number {
  const d = new Date(`${serviceDate}T00:00:00Z`).getUTCDay();
  return d === 0 ? 7 : d;
}

export function isOperatingDay(
  serviceDate: string,
  optionDays: readonly number[] | null | undefined,
  productDays: readonly number[] | null | undefined,
): boolean {
  const dow = isoDayOfWeek(serviceDate);
  const allows = (days: readonly number[] | null | undefined) => !days || days.length === 0 || days.includes(dow);
  return allows(optionDays) && allows(productDays);
}
