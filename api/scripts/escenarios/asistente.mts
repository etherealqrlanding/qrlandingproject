// Escenario de integración contra la base LOCAL (se niega si DATABASE_URL no es localhost).
// Lo corre el índice de solidez (`npm run solidez`) o a mano: `npx tsx scripts/escenarios/asistente.mts`
// desde api/. Crea sus propios datos de prueba con las funciones reales y los borra al final.
// Última línea: "N OK, M fallas" (el índice la lee). Sale con 1 si algo falla.
//
// Cubre las herramientas del asistente del admin: que cada una responda con datos reales y, sobre
// todo, que la transacción de solo lectura RECHACE cualquier escritura (la garantía no es el prompt).
// No llama a la API de Anthropic.
import { config } from '../../src/config.ts';
import { pool } from '../../src/db.ts';
import { createPendingOrder } from '../../src/repos/orders.ts';
import { withReadOnly } from '../../src/assistant/readOnly.ts';
import { toolsByName } from '../../src/assistant/tools.ts';
import { DATASETS } from '../../src/assistant/datasets.ts';
import { uploadTicket, type UploadDeps } from '../../src/assistant/ticketUpload.ts';
import { TrelloError } from '../../src/assistant/trelloClient.ts';

if (!/localhost|127\.0\.0\.1/.test(config.DATABASE_URL)) throw new Error('solo local');

const opt = (await pool.query(`SELECT o.id, o.product_id, o.default_capacity_per_day, o.name_es, p.name FROM product_options o JOIN products p ON p.id = o.product_id WHERE o.is_active AND p.is_active ORDER BY o.id LIMIT 1`)).rows[0];
const seller = (await pool.query(`SELECT code FROM sellers WHERE is_active AND NOT is_house ORDER BY id LIMIT 1`)).rows[0];
const date = new Date(Date.now() + 50 * 86_400_000).toISOString().slice(0, 10);
let orderId = 0;

let ok = 0, bad = 0;
const check = (n: string, pasa: boolean, d = '') => { pasa ? ok++ : bad++; console.log(`${pasa ? '✓' : '✗'} ${n}${d ? `  (${d})` : ''}`); };
const run = (name: string, input: unknown) => toolsByName.get(name)!.run(input) as Promise<Record<string, unknown>>;

try {
  // ── La garantía: solo lectura de verdad ──
  let rejected = false;
  try {
    await withReadOnly((db) => db.query(`UPDATE orders SET customer_name = customer_name WHERE id = -1`));
  } catch (e) { rejected = /read-only/i.test((e as Error).message); }
  check('1. 🔴 una escritura dentro de la transacción del asistente es rechazada por Postgres', rejected);
  let timedOut = false;
  try { await withReadOnly((db) => db.query(`SELECT pg_sleep(6)`)); } catch (e) { timedOut = /timeout|cancel/i.test((e as Error).message); }
  check('2. una consulta que se cuelga se corta sola (timeout de 5 s)', timedOut);

  // ── Datos de prueba ──
  const o = await createPendingOrder({
    customer: { name: 'Cliente Asistente', email: 'asistente@ejemplo.com', nationality: 'AR' },
    item: {
      product_id: opt.product_id, option_id: opt.id, product_name_snapshot: opt.name, option_name_snapshot: opt.name_es,
      service_date: date, adults: 2, children: 0, unit_price_adult_usd: 100, unit_price_child_usd: null, subtotal_usd: 200,
      transfer_qty: 0, transfer_hotel: null, transfer_room: null, infants: 0, infant_transfer_usd: 0, net_total_usd: 140,
    },
    total_usd: 200, total_ars: 200000, exchange_rate_used: 1000, commission_exchange_rate_used: 1000,
    ref_code: seller.code, payment_method: 'cash', default_capacity_per_day: opt.default_capacity_per_day,
  } as Parameters<typeof createPendingOrder>[0]);
  orderId = o.id;
  await pool.query(`INSERT INTO payment_events (order_id, event_type, payload) VALUES ($1, 'addon_apply_mismatch', $2::jsonb)`,
    [orderId, JSON.stringify({ access_token: 'secreto', motivo: 'prueba' })]);
  const codigo = String(o.public_id).slice(0, 8);
  const numero = o.order_number;

  // ── Herramientas ──
  const busq = await run('buscar_ordenes', { texto: 'cliente asistente' });
  check('3. buscar_ordenes encuentra por nombre del cliente', (busq.resultados as number) >= 1);
  const porCodigo = await run('buscar_ordenes', { texto: codigo });
  check('4. buscar_ordenes encuentra por código corto y devuelve su número', (porCodigo.ordenes as Array<{ numero: number }>).some((r) => r.numero === numero));
  const porNumero = await run('buscar_ordenes', { texto: `#${numero}` });
  check('4b. buscar_ordenes encuentra por número de reserva (#1042)', (porNumero.ordenes as Array<{ numero: number }>).some((r) => r.numero === numero));
  const porNumeroSolo = await run('buscar_ordenes', { texto: String(numero) });
  check('4c. y también con el número solo', (porNumeroSolo.ordenes as Array<{ numero: number }>).some((r) => r.numero === numero));
  const detNum = await run('detalle_orden', { codigo: `#${numero}` });
  check('4d. detalle_orden acepta el número de reserva', (detNum.orden as Record<string, unknown> | undefined)?.numero === numero);

  const det = await run('detalle_orden', { codigo });
  const orden = det.orden as Record<string, unknown> | undefined;
  check('5. detalle_orden trae la orden con su recomendador y comisión', orden?.recomendador === seller.code && orden?.comision_usd != null, JSON.stringify(orden?.estado));
  const ev = (det.eventos as Array<{ tipo: string; payload: Record<string, unknown> }>).find((e) => e.tipo === 'addon_apply_mismatch');
  check('6. 🔴 los eventos llegan al modelo sin secretos', ev?.payload.access_token === '[oculto]' && ev?.payload.motivo === 'prueba');
  check('7. un código inválido devuelve un error claro, no una consulta', typeof (await run('detalle_orden', { codigo: "x'--" })).error === 'string');

  const disp = await run('disponibilidad', { fecha: date });
  const fila = (disp.servicios as Array<{ servicio: string; ocupado: number }>).find((s) => s.servicio === opt.name_es);
  check('8. disponibilidad cuenta la orden pendiente en el cupo ocupado', (fila?.ocupado ?? 0) >= 2, `ocupado ${fila?.ocupado}`);

  const rec = await run('recomendador', { texto: seller.code });
  check('9. recomendador trae su resumen y últimas ventas', rec.resumen != null && Array.isArray(rec.ultimas_ventas));

  const revisar = await run('eventos_a_revisar', { horas: 1 });
  check('10. eventos_a_revisar muestra el problema recién registrado', (revisar.eventos as Array<{ orden: string }>).some((e) => e.orden === `#${numero}`));

  const resumen = await run('resumen_negocio', {});
  check('11. resumen_negocio responde con el estado de hoy', Array.isArray(resumen.por_estado_y_medio) && resumen.ahora != null);

  const sist = await run('estado_sistema', {});
  check('12. estado_sistema responde (y lee el índice de solidez del repo)', sist.api_viva === true && sist.indice_de_solidez != null);

  // ── consultar_datos: todos los datos, y que cada SQL de la lista blanca ande de verdad ──
  const rotas: string[] = [];
  for (const [conjunto, d] of Object.entries(DATASETS)) {
    const cols = Object.entries(d.columnas);
    const valor = { texto: 'a', numero: '1', si_no: 'true', fecha: date, momento: date } as const;
    const pedidos: Array<Record<string, unknown>> = [
      { columnas: cols.map(([c]) => c) },
      // Cada columna con cada operador que admite su tipo, y ordenada.
      ...cols.flatMap(([columna, [, tipo]]) => [
        { orden: { columna } },
        ...['igual', 'distinto', 'vacio', 'no_vacio', ...(tipo === 'texto' ? ['contiene'] : tipo === 'si_no' ? [] : ['mayor_o_igual', 'menor_o_igual'])]
          .map((operador) => ({ filtros: [{ columna, operador, valor: valor[tipo] }] })),
        { agrupar_por: [columna] },
        ...(tipo === 'numero' ? [{ sumar: [columna] }] : []),
      ]),
    ];
    for (const p of pedidos) {
      try {
        await toolsByName.get('consultar_datos')!.run({ conjunto, ...p }, { role: 'super_admin' });
      } catch (e) { rotas.push(`${conjunto} ${JSON.stringify(p).slice(0, 80)}: ${(e as Error).message}`); break; }
    }
  }
  check(`13. consultar_datos: los ${Object.keys(DATASETS).length} conjuntos responden con cualquier columna, filtro, grupo y suma`, rotas.length === 0, rotas.slice(0, 3).join(' | '));

  const todos = await run('consultar_datos', { conjunto: 'recomendadores', limite: 200 });
  const { rows: [n] } = await pool.query(`SELECT COUNT(*)::int AS n FROM sellers`);
  check('14. lista TODOS los recomendadores con sus nombres', todos.total_encontrado === n.n && (todos.filas as Array<{ nombre: string }>).every((f) => f.nombre), `${todos.total_encontrado} de ${n.n}`);

  const saldo = await run('consultar_datos', { conjunto: 'recomendadores', columnas: ['neto_efectivo_por_rendir_usd', 'comision_online_pendiente_usd'], filtros: [{ columna: 'codigo', operador: 'igual', valor: seller.code }] });
  const uno = (await run('recomendador', { texto: seller.code })).resumen as Record<string, number> | undefined;
  const fs0 = (saldo.filas as Array<Record<string, number>>)[0];
  check('15. los saldos del listado coinciden con la ficha del recomendador', !uno || (Math.abs(fs0.neto_efectivo_por_rendir_usd - uno.neto_efectivo_por_rendir_usd) < 0.01 && Math.abs(fs0.comision_online_pendiente_usd - uno.comision_online_pendiente_usd) < 0.01));

  const propia = await run('consultar_datos', { conjunto: 'ordenes', filtros: [{ columna: 'codigo', operador: 'igual', valor: codigo }], sumar: ['total_usd'] });
  check('16. los totales no duplican órdenes', (propia.filas as Array<{ cantidad: number; suma_total_usd: number }>)[0].cantidad === 1 && (propia.filas as Array<{ suma_total_usd: number }>)[0].suma_total_usd === 200);

  const negado = await toolsByName.get('consultar_datos')!.run({ conjunto: 'usuarios_admin' }, { role: 'admin' }) as Record<string, unknown>;
  check('17. 🔴 los usuarios del panel no se le muestran a un admin que no es super_admin', typeof negado.error === 'string' && !negado.filas);

  // ── Subir a Trello: una sola tarjeta por ticket (Trello simulado, no se llama a nadie) ──
  const admins = (await pool.query(`SELECT id FROM admin_users ORDER BY created_at LIMIT 2`)).rows;
  const adminId: string = admins[0].id;
  const conv = (await pool.query(`INSERT INTO assistant_conversations (admin_id, session_id, title) VALUES ($1, $2, 'escenario') RETURNING public_id`, [adminId, `sesn_escenario_${Date.now()}`])).rows[0];
  const ticketId = `sevt_escenario_${Date.now()}`;
  let creadas = 0;
  const renombres: string[] = [];
  const deps: UploadDeps = {
    findTicket: async (_s, id) => (id.startsWith('sevt_escenario') ? { titulo: '[BUG] prueba', cuerpo: 'detalle' } : null),
    createCard: async () => { creadas++; await new Promise((r) => setTimeout(r, 150)); return { id: `card${creadas}`, url: `https://trello.com/c/prueba${creadas}`, numero: 40 + creadas }; },
    renameCard: async (_id, name) => { renombres.push(name); },
  };
  const pedido = { adminId, adminName: 'Escenario', conversationPublicId: conv.public_id, ticketId };
  const rechazo = async (p: Promise<unknown>) => p.then(() => 0, (e: { status?: number }) => e.status ?? -1);
  try {
    check('18. otro admin no puede subir un ticket de una conversación ajena', await rechazo(uploadTicket(deps, { ...pedido, adminId: '00000000-0000-4000-8000-000000000000' })) === 404 && creadas === 0);
    check('19. un ticket que no está en la conversación no se sube', await rechazo(uploadTicket(deps, { ...pedido, ticketId: 'sevt_inventado' })) === 404 && creadas === 0);
    const fallo = await rechazo(uploadTicket({ ...deps, createCard: async () => { throw new TrelloError('sin credenciales'); } }, pedido));
    const { rows: [libre] } = await pool.query(`SELECT COUNT(*)::int AS n FROM assistant_tickets WHERE ticket_id = $1`, [ticketId]);
    check('20. si Trello falla se avisa y se puede reintentar', fallo === 502 && libre.n === 0);
    const dos = await Promise.allSettled([uploadTicket(deps, pedido), uploadTicket(deps, pedido)]);
    check('21. 🔴 dos clics a la vez crean una sola tarjeta', creadas === 1 && dos.filter((r) => r.status === 'fulfilled').length >= 1, `${creadas} creada(s)`);
    const otra = await uploadTicket(deps, pedido);
    check('22. volver a subirlo devuelve la misma tarjeta', otra.yaExistia && otra.url === 'https://trello.com/c/prueba1' && creadas === 1);
    check('23. la tarjeta queda con su identificador y el admin lo recibe', otra.code === 'BUG-41' && renombres[0] === 'BUG-41 · prueba', `${otra.code} / ${renombres[0]}`);
    const reportes = await run('consultar_datos', { conjunto: 'reportes_a_desarrollo', filtros: [{ columna: 'identificador', operador: 'igual', valor: 'bug-41' }] });
    check('24. el asistente puede consultar los reportes cargados por su identificador', reportes.total_encontrado === 1);
    await pool.query(`DELETE FROM assistant_tickets WHERE ticket_id = $1`, [ticketId]);
    const sinNombre = await uploadTicket({ ...deps, renameCard: async () => { throw new TrelloError('no dejó'); } }, pedido);
    check('25. si el renombre falla, la carga igual se confirma con su identificador', sinNombre.code === 'BUG-42' && !sinNombre.yaExistia);
  } finally {
    await pool.query(`DELETE FROM assistant_tickets WHERE ticket_id = $1`, [ticketId]);
    await pool.query(`DELETE FROM assistant_conversations WHERE public_id = $1`, [conv.public_id]);
  }
} finally {
  if (orderId) {
    for (const t of ['order_addons', 'payment_events', 'order_attributions', 'order_items']) {
      await pool.query(`DELETE FROM ${t} WHERE order_id = $1`, [orderId]).catch((e) => console.error(t, e.message));
    }
    await pool.query(`DELETE FROM seller_notifications WHERE metadata->>'order_id' = $1`, [String(orderId)]).catch(() => {});
    await pool.query(`DELETE FROM orders WHERE id = $1`, [orderId]);
  }
  console.log(`\n${ok} OK, ${bad} fallas · datos de prueba borrados`);
  await pool.end();
  process.exit(bad ? 1 : 0);
}
