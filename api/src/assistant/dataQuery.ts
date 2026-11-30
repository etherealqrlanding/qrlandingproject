// Arma la consulta de `consultar_datos` (sin base ni config: testeado en dataQuery.test.ts).
//
// El asistente tiene que poder ver TODOS los datos del negocio, pero sin SQL libre: el modelo elige un
// conjunto, columnas, filtros, agrupación y orden, y acá solo se aceptan las columnas declaradas en
// datasets.ts. Los nombres salen de esa lista blanca y los valores van siempre como parámetros.
import { parseDate } from './assistantLogic.js';

export type ColumnType = 'texto' | 'numero' | 'si_no' | 'fecha' | 'momento';

export interface Dataset {
  descripcion: string;
  from: string;
  columnas: Record<string, readonly [expr: string, type: ColumnType]>;
  porDefecto: string[];
  orden: { columna: string; descendente?: boolean };
  soloSuperAdmin?: boolean;
}

export const OPERADORES = ['igual', 'distinto', 'contiene', 'mayor_o_igual', 'menor_o_igual', 'vacio', 'no_vacio'] as const;

export interface DataRequest {
  columnas?: string[];
  filtros?: Array<{ columna: string; operador: (typeof OPERADORES)[number]; valor?: string | number | boolean }>;
  agrupar_por?: string[];
  sumar?: string[];
  orden?: { columna: string; descendente?: boolean };
  limite?: number;
  desde?: number;
}

export const LIMITE_POR_DEFECTO = 50;
export const LIMITE_MAXIMO = 200;
const ZONA = 'America/Argentina/Buenos_Aires';

/** Error de pedido mal armado: el mensaje vuelve al modelo para que lo corrija. */
export class DataQueryError extends Error {}

function column(ds: Dataset, name: string): readonly [string, ColumnType] {
  if (!Object.hasOwn(ds.columnas, name)) {
    throw new DataQueryError(`No existe la columna "${name}". Columnas disponibles: ${Object.keys(ds.columnas).join(', ')}.`);
  }
  return ds.columnas[name];
}

function output([expr, type]: readonly [string, ColumnType]): string {
  if (type === 'momento') return `to_char((${expr}) AT TIME ZONE '${ZONA}', 'YYYY-MM-DD HH24:MI')`;
  if (type === 'fecha') return `to_char((${expr}), 'YYYY-MM-DD')`;
  if (type === 'numero') return `(${expr})::float`;
  if (type === 'texto') return `(${expr})::text`;
  return `(${expr})`;
}

function condition(ds: Dataset, f: NonNullable<DataRequest['filtros']>[number], params: unknown[]): string {
  const [expr, type] = column(ds, f.columna);
  const empty = type === 'texto' ? `NULLIF((${expr})::text, '') IS NULL` : `(${expr}) IS NULL`;
  if (f.operador === 'vacio') return empty;
  if (f.operador === 'no_vacio') return `NOT (${empty})`;
  if (f.valor === undefined || f.valor === '') throw new DataQueryError(`El filtro sobre "${f.columna}" necesita un valor.`);
  const raw = String(f.valor).trim();
  const bad = (hint: string) => new DataQueryError(`Valor inválido para "${f.columna}": ${hint}.`);
  const add = (v: unknown) => `$${params.push(v)}`;
  const compare = f.operador === 'mayor_o_igual' ? '>=' : f.operador === 'menor_o_igual' ? '<=' : null;

  if (f.operador === 'contiene') {
    if (type !== 'texto') throw new DataQueryError(`"contiene" solo sirve para columnas de texto, y "${f.columna}" no lo es.`);
    return `LOWER((${expr})::text) LIKE ${add(`%${raw.toLowerCase().replace(/[\\%_]/g, '\\$&')}%`)}`;
  }
  if (type === 'texto') {
    if (compare) throw new DataQueryError(`"${f.columna}" es texto: usá igual, distinto o contiene.`);
    return `LOWER((${expr})::text) ${f.operador === 'igual' ? 'IS NOT DISTINCT FROM' : 'IS DISTINCT FROM'} LOWER(${add(raw)}::text)`;
  }
  if (type === 'si_no') {
    if (compare) throw new DataQueryError(`"${f.columna}" es sí/no: usá igual o distinto.`);
    const v = /^(true|si|sí)$/i.test(raw) ? true : /^(false|no)$/i.test(raw) ? false : null;
    if (v === null) throw bad('usá true o false');
    return `(${expr}) ${f.operador === 'igual' ? 'IS NOT DISTINCT FROM' : 'IS DISTINCT FROM'} ${add(v)}::boolean`;
  }
  const op = compare ?? (f.operador === 'igual' ? 'IS NOT DISTINCT FROM' : 'IS DISTINCT FROM');
  if (type === 'numero') {
    const n = Number(raw);
    if (!Number.isFinite(n)) throw bad('tiene que ser un número');
    return `(${expr})::numeric ${op} ${add(n)}::numeric`;
  }
  const date = parseDate(raw);
  if (!date) throw bad('usá una fecha YYYY-MM-DD');
  const day = type === 'momento' ? `((${expr}) AT TIME ZONE '${ZONA}')::date` : `(${expr})::date`;
  return `${day} ${op} ${add(date)}::date`;
}

export function buildDataQuery(ds: Dataset, req: DataRequest): { sql: string; params: unknown[]; limite: number } {
  const params: unknown[] = [];
  const where = (req.filtros ?? []).map((f) => condition(ds, f, params));
  const groups = req.agrupar_por ?? [];
  const sums = req.sumar ?? [];
  const select: string[] = [];
  let groupBy = '';
  let orderBy: string;
  const direction = (desc?: boolean) => (desc ? 'DESC' : 'ASC');

  if (groups.length || sums.length) {
    // Resumen: una fila por grupo (o una sola si solo se pide sumar), con cantidad y sumas.
    const outputs: string[] = [];
    for (const g of groups) { select.push(`${output(column(ds, g))} AS "${g}"`); outputs.push(g); }
    select.push('COUNT(*)::int AS "cantidad"');
    outputs.push('cantidad');
    for (const s of sums) {
      const [expr, type] = column(ds, s);
      if (type !== 'numero') throw new DataQueryError(`Solo se pueden sumar columnas numéricas, y "${s}" no lo es.`);
      select.push(`ROUND(COALESCE(SUM(${expr}), 0)::numeric, 2)::float AS "suma_${s}"`);
      outputs.push(`suma_${s}`);
    }
    if (groups.length) groupBy = ` GROUP BY ${groups.map((_, i) => i + 1).join(', ')}`;
    const order = req.orden ?? { columna: 'cantidad', descendente: true };
    if (!outputs.includes(order.columna)) {
      throw new DataQueryError(`En un resumen solo se puede ordenar por: ${outputs.join(', ')}.`);
    }
    orderBy = `"${order.columna}" ${direction(order.descendente)}`;
  } else {
    for (const c of req.columnas?.length ? req.columnas : ds.porDefecto) select.push(`${output(column(ds, c))} AS "${c}"`);
    const order = req.orden ?? ds.orden;
    orderBy = `${column(ds, order.columna)[0]} ${direction(order.descendente)} NULLS LAST`;
  }

  const limite = Math.min(Math.max(Math.trunc(req.limite ?? LIMITE_POR_DEFECTO), 1), LIMITE_MAXIMO);
  const offset = Math.max(Math.trunc(req.desde ?? 0), 0);
  const sql = `SELECT ${select.join(', ')}, COUNT(*) OVER()::int AS "_total" FROM ${ds.from}`
    + (where.length ? ` WHERE ${where.join(' AND ')}` : '')
    + `${groupBy} ORDER BY ${orderBy} LIMIT ${limite} OFFSET ${offset}`;
  return { sql, params, limite };
}
