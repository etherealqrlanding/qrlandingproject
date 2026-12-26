// Video 3 — «Seguí tus órdenes y liquidaciones» (portal del recomendador). Ver videos/ESTILO.md.
// Desde api/:  npx tsx ../videos/ordenes/grabar.mts   (BOCETO=1 para revisar rápido; SIN_BUILD=1 reutiliza la web compilada)
import { join } from 'node:path';
import { crearRecomendador, abrirNavegador, entrarComoRecomendador, SITIO, cerrar, dormir, decir, RAIZ } from '../lib/entorno.mts';
import { prepararDirector, director } from '../lib/director.mts';
import { Grabadora } from '../lib/grabadora.mts';
import { Voz } from '../lib/voz.mts';
import { reservaEjemplo, ventaOnlineEjemplo } from '../lib/datos.mts';
import { FRASES, AJUSTES } from './frases.mts';

const SALIDA = join(RAIZ, 'videos', 'salida');
await crearRecomendador('Hotel Demo - Recepción');
const { ctx, page } = await abrirNavegador();
await prepararDirector(ctx);
const d = director(page);
const boceto = !!process.env.BOCETO;
const grab = new Grabadora(page, join(SALIDA, '_cuadros-ordenes'), boceto ? 960 : 1920, boceto ? 540 : 1080);
const voz = new Voz(join(SALIDA, '_voz-ordenes'));
await voz.preparar(FRASES, AJUSTES);

async function explicar(id: string, locs: any, tarjeta: { titulo: string; items: string[] }, lado: 'der' | 'izq' | 'abajo' = 'der') {
  await d.nota(locs, tarjeta, lado);
  voz.decir(id); await voz.fin();
  await d.quitar(); await dormir(300);
}

try {
  // Datos de ejemplo: 3 en efectivo (pendiente, cobrada, rendida) y 2 online (una liquidada y otra pendiente).
  await reservaEjemplo('Lucía Fernández', 2, 12, 'pendiente', 1);
  await reservaEjemplo('Carlos Méndez', 3, 9, 'cobrada', 2);
  await reservaEjemplo('Sofía Ramos', 2, 6, 'rendida', 3);
  await ventaOnlineEjemplo(await reservaEjemplo('Martín Silva', 2, 15, 'cobrada', 4), true);
  await ventaOnlineEjemplo(await reservaEjemplo('Ana Torres', 2, 18, 'cobrada', 5), false);

  await entrarComoRecomendador(page);
  await page.goto(`${SITIO}/seller`);
  await page.getByText('Tu perfil de recomendador').waitFor(); await dormir(900);
  await d.cartel({ instante: true, logo: true, kicker: 'Portal de recomendadores', titulo: 'Seguí tus órdenes y liquidaciones', texto: 'Tus ventas y tus cobros, siempre al día' });
  await dormir(300);
  await grab.iniciar();
  await dormir(300); voz.marcarInicio(grab.primerCuadro);
  voz.decir('0'); await voz.fin();
  await d.cartel(null); await dormir(400);

  // 1 — Órdenes y estados
  await d.texto('En <b>Órdenes</b> ves todas tus ventas', 1); voz.decir('1');
  const menuOrdenes = page.getByRole('link', { name: 'Órdenes' });
  await d.resaltar(menuOrdenes); await dormir(400);
  await d.tocar(menuOrdenes); await d.quitar();
  await page.locator('tbody tr').first().waitFor(); await dormir(500);
  await voz.fin();
  const estados = await page.locator('tbody tr').evaluateAll((trs) => trs.length);
  const celdasEstado = [];
  for (let i = 0; i < estados; i++) celdasEstado.push(page.locator('tbody tr').nth(i).locator('td').nth(4));
  await explicar('1x', celdasEstado, {
    titulo: 'Estados de una venta',
    items: ['<b>Pendiente:</b> todavía no la cobraste', '<b>Cobrada:</b> ya cobraste; falta rendir el neto', '<b>Rendida:</b> todo saldado', '<b>Pagada:</b> venta online ya cobrada'],
  }, 'izq');

  // 2 — Filtros
  await d.texto('Filtrá por <b>estado</b> o por <b>fechas</b>', 2); voz.decir('2');
  const filtro = page.locator('button[aria-haspopup="listbox"]').first();
  await d.resaltar([filtro, page.getByText('Rango de fechas').first()]); await dormir(500);
  await d.tocar(filtro); await dormir(300);
  await d.tocar(page.getByRole('option', { name: 'Cobradas' })); await dormir(900);
  await d.tocar(filtro); await dormir(300);
  await d.tocar(page.getByRole('option', { name: 'Todas' })); await d.quitar();
  await page.locator('tbody tr').nth(2).waitFor();
  await voz.fin();

  // 3 — Columna Liquidado
  await d.texto('La columna <b>Liquidado</b>', 3); voz.decir('3');
  const n = await page.locator('tbody tr').count();
  const celdasLiq = [page.locator('thead th').nth(7)];
  for (let i = 0; i < n; i++) celdasLiq.push(page.locator('tbody tr').nth(i).locator('td').nth(7));
  await d.mover(celdasLiq[1], 600);
  await voz.fin();
  await explicar('3x', celdasLiq, {
    titulo: 'Liquidado',
    items: ['<b>Tilde verde:</b> venta saldada', '<b>Pdte.:</b> falta rendir el neto (efectivo) o recibir tu incentivo (online)'],
  }, 'izq');

  // 4 — Detalle
  await d.texto('Tocá una venta para ver el <b>detalle</b>', 4); voz.decir('4');
  const fila = page.locator('tbody tr', { hasText: 'Carlos Méndez' });
  await d.tocar(fila); await dormir(900);
  await voz.fin();
  const neto = page.getByText('Neto a rendir', { exact: true }).filter({ visible: true }).first();
  await explicar('4x', [neto, neto.locator('xpath=following-sibling::*[1]')], {
    titulo: 'Neto a rendir',
    items: ['En efectivo, rendís el <b>neto</b>', 'Tu ganancia: lo que cobrás <b>menos el neto</b>'],
  }, 'izq');

  // 5 — Mi cuenta
  await d.texto('En <b>Mi cuenta</b>, lo que cobrás y el historial', 5); voz.decir('5');
  const menuLiq = page.getByRole('link', { name: 'Mi cuenta' });
  await d.resaltar(menuLiq); await dormir(400);
  await d.tocar(menuLiq); await d.quitar();
  await page.getByRole('heading', { name: 'Mi cuenta', exact: true }).waitFor(); await dormir(900);
  await voz.fin();
  const movimiento = page.locator('table > tbody > tr').first(); // la primera: el subtítulo no la tapa
  await explicar('5x', movimiento, {
    titulo: 'Cómo se liquida',
    items: ['<b>Online:</b> nosotros cobramos y te liquidamos tu incentivo', '<b>Efectivo:</b> vos cobrás y rendís el neto', 'Cada liquidación te llega por <b>mail</b> y como aviso en el portal'],
  }, 'abajo');

  await d.texto('Tocá un movimiento y <b>Ver la orden</b>', 5); voz.decir('5b');
  await d.tocar(movimiento, 400);
  const verOrden = page.getByRole('link', { name: /Ver la orden/ }).filter({ visible: true }).first();
  await verOrden.waitFor(); await dormir(800);
  await d.resaltar(verOrden); await dormir(500);
  await d.tocar(verOrden, 400); await d.quitar();
  await page.getByRole('heading', { name: 'Órdenes', exact: true }).waitFor(); await dormir(900);
  await voz.fin();

  // 6 — Cierre
  await d.texto(null); await dormir(300);
  await d.cartel({ logo: true, kicker: 'Así de simple', titulo: 'Todo bajo control', texto: 'Tus ventas y tus cobros, en un solo lugar' });
  voz.decir('6'); await voz.fin(); await dormir(2500);

  await grab.detener();
  const pista = join(SALIDA, '_voz-ordenes', 'pista.wav');
  voz.pista(pista);
  const r = grab.montar(join(SALIDA, boceto ? 'ordenes-boceto.mp4' : 'ordenes-malena.mp4'), pista);
  decir(`Video listo: ${r.cuadros} cuadros, ${r.segundos.toFixed(1)} s`);
} catch (e) {
  await page.screenshot({ path: join(SALIDA, 'error-ordenes.png') }).catch(() => {});
  decir('ERROR: ' + (e as Error).message.split('\n').slice(0, 6).join(' | '));
  await grab.detener().catch(() => {});
}
await cerrar();
