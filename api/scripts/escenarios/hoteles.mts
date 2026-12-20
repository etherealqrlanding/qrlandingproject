// Escenario contra la base LOCAL: hoteles de retiro editables (migración 086, repos/hotels.ts, registro del servidor).
// Desde api/: npx tsx scripts/escenarios/hoteles.mts   → última línea "N OK, M fallas".
import { config } from '../../src/config.ts';
import { pool } from '../../src/db.ts';
import { createHotel, updateHotel, setHotelActive, deleteHotel, countHotelUses, listHotels } from '../../src/repos/hotels.ts';
import { reloadHotels } from '../../src/services/hotels.ts';
import { zoneOfHotel, isSelectableHotel } from '../../src/services/transferZoneLogic.ts';

if (!/localhost|127\.0\.0\.1/.test(config.DATABASE_URL)) throw new Error('solo local');
let ok = 0, bad = 0;
const check = (n: string, pasa: boolean, d = '') => { pasa ? ok++ : bad++; console.log(`${pasa ? '✓' : '✗'} ${n}${d ? `  (${d})` : ''}`); };

const todos = await listHotels();
check('la carga inicial trae el listado nuevo (≥ 243 activos)', todos.filter((h) => h.active).length >= 243, String(todos.length));
check('todas las zonas son de las 6 válidas', todos.every((h) => ['San Telmo', 'Puerto Madero', 'Palermo', 'Retiro', 'Recoleta', 'Centro'].includes(h.zone)));

const nuevo = await createHotel({ name: 'Hotel Prueba Escenario', address: 'Calle Falsa 123', zone: 'Palermo' });
await reloadHotels();
check('un hotel agregado se ofrece y tiene tarifa Palermo', isSelectableHotel('Hotel Prueba Escenario – Calle Falsa 123') && zoneOfHotel('Hotel Prueba Escenario – Calle Falsa 123') === 'palermo');
let dup = false;
try { await createHotel({ name: 'hotel prueba escenario', address: 'calle falsa 123', zone: 'Centro' }); } catch (e) { dup = (e as { code?: string }).code === '23505'; }
check('no deja duplicar nombre + dirección (sin importar mayúsculas)', dup);

await updateHotel(nuevo.id, { name: 'Hotel Prueba Escenario', address: 'Calle Falsa 123', zone: 'Centro' });
await reloadHotels();
check('cambiar la zona cambia la tarifa', zoneOfHotel('Hotel Prueba Escenario – Calle Falsa 123') === 'centro');

await setHotelActive(nuevo.id, false);
await reloadHotels();
check('desactivado: ya no se ofrece pero conserva su zona', !isSelectableHotel('Hotel Prueba Escenario – Calle Falsa 123') && zoneOfHotel('Hotel Prueba Escenario – Calle Falsa 123') === 'centro');
check('sin reservas: 0 usos', (await countHotelUses(nuevo)) === 0);

// Uso real: un cupo en espera / ítem con ese hotel guardado cuenta como uso (consulta ejecutada de verdad).
const algunoUsado = (await pool.query(`SELECT transfer_hotel FROM order_items WHERE transfer_hotel IS NOT NULL LIMIT 1`)).rows[0];
if (algunoUsado) {
  const [name, ...rest] = (algunoUsado.transfer_hotel as string).split(' – ');
  check('la consulta de usos corre sobre reservas reales', (await countHotelUses({ name, address: rest.join(' – ') })) >= 1);
} else check('la consulta de usos corre (sin reservas locales para comparar)', (await countHotelUses({ name: 'x', address: 'y' })) === 0);

await deleteHotel(nuevo.id);
await reloadHotels();
check('eliminado: desaparece', zoneOfHotel('Hotel Prueba Escenario – Calle Falsa 123') === null);

console.log(`${ok} OK, ${bad} fallas`);
await pool.end();
process.exit(bad ? 1 : 0);
