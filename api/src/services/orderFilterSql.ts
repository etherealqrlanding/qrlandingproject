// Filtros compartidos por Órdenes y los dos Archivos (admin y recomendador). Puro: arma el SQL, no consulta.
const ZONA = `AT TIME ZONE 'America/Argentina/Buenos_Aires'`;

/** Creada desde el inicio de ese día en Buenos Aires. La base corre en UTC: sin la zona, lo vendido desde las 21 h caía en el día siguiente. */
export const createdFromSql = (param: number): string => `o.created_at >= ($${param}::date)::timestamp ${ZONA}`;

/** Creada hasta el final de ese día en Buenos Aires. */
export const createdToSql = (param: number): string => `o.created_at < ($${param}::date + INTERVAL '1 day') ${ZONA}`;

/** "#1042" o "1042" → 1042; cualquier otra búsqueda → null. */
export function orderNumberFromSearch(search: string): number | null {
  const m = /^#?\s*(\d{3,9})$/.exec(search.trim());
  return m ? Number(m[1]) : null;
}

/** Búsqueda por número de reserva, nombre o email. Agrega sus parámetros a `params` y devuelve la condición. */
export function orderSearchSql(search: string, params: unknown[]): string {
  params.push(`%${search.trim().toLowerCase()}%`);
  const texto = `LOWER(o.customer_name) LIKE $${params.length} OR LOWER(o.customer_email) LIKE $${params.length}`;
  const numero = orderNumberFromSearch(search);
  if (numero == null) return `(${texto})`;
  params.push(numero);
  return `(o.order_number = $${params.length} OR ${texto})`;
}
