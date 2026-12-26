// Video «Cuánto ganás con cada venta» — portal del recomendador. Ver videos/ESTILO.md.
// Sin números concretos en la voz ni en las tarjetas (los incentivos cambian).
// Desde api/:  npx tsx ../videos/ganancias/grabar.mts   (BOCETO=1 para revisar rápido; SIN_BUILD=1 reutiliza la web compilada)
import { join } from 'node:path';
import { crearRecomendador, abrirNavegador, entrarComoRecomendador, SITIO, cerrar, dormir, decir, RAIZ } from '../lib/entorno.mts';
import { prepararDirector, director } from '../lib/director.mts';
import { Grabadora } from '../lib/grabadora.mts';
import { Voz } from '../lib/voz.mts';
import { reservaEjemplo, ventaOnlineEjemplo, ventaMesAnterior, escaneosEjemplo } from '../lib/datos.mts';
import { FRASES, AJUSTES } from './frases.mts';

const SALIDA = join(RAIZ, 'videos', 'salida');
await crearRecomendador('Hotel Demo - Recepción');
const { ctx, page } = await abrirNavegador();
await prepararDirector(ctx);
const d = director(page);
const boceto = !!process.env.BOCETO;
const grab = new Grabadora(page, join(SALIDA, '_cuadros-ganancias'), boceto ? 960 : 1920, boceto ? 540 : 1080);
const voz = new Voz(join(SALIDA, '_voz-ganancias'));
await voz.preparar(FRASES, AJUSTES);

async function explicar(id: string, locs: any, tarjeta: { titulo: string; items: string[] }, lado: 'der' | 'izq' | 'abajo' = 'der') {
  await d.nota(locs, tarjeta, lado);
  voz.decir(id); await voz.fin();
  await d.quitar(); await dormir(300);
}
async function irA(nombre: string | RegExp, titulo: string) {
  const link = page.getByRole('link', { name: nombre }).first();
  await d.resaltar(link); await dormir(400);
  await d.tocar(link); await d.quitar();
  await page.getByRole('heading', { name: titulo, exact: true }).waitFor({ timeout: 15000 });
  await page.waitForFunction(() => [...document.images].every((i) => i.complete), null, { timeout: 10000 }).catch(() => {});
  await dormir(600);
}
const tarjetaDe = (etiqueta: string) => page.getByText(etiqueta, { exact: true }).first().locator('xpath=ancestor::div[contains(@class,"rounded")][1]');

try {
  await reservaEjemplo('Carlos Méndez', 3, 9, 'cobrada', 2);
  await ventaOnlineEjemplo(await reservaEjemplo('Martín Silva', 2, 15, 'cobrada', 4), true);
  await ventaOnlineEjemplo(await reservaEjemplo('Ana Torres', 2, 18, 'cobrada', 5), false);

  await ventaMesAnterior(await reservaEjemplo('Rosa Díaz', 5, 20, 'rendida', 6));
  await escaneosEjemplo(page);
  await entrarComoRecomendador(page);
  await page.goto(`${SITIO}/seller`);
  await page.getByText('Tu perfil de recomendador').waitFor();
  await page.waitForFunction(() => [...document.images].every((i) => i.complete && i.naturalWidth > 0), null, { timeout: 15000 }).catch(() => {});
  await dormir(800);
  await d.cartel({ instante: true, logo: true, kicker: 'Portal de recomendadores', titulo: 'Cuánto ganás con cada venta', texto: 'Y cuándo lo cobrás' });
  await dormir(300);
  await grab.iniciar();
  await dormir(300); voz.marcarInicio(grab.primerCuadro);
  voz.decir('0'); await voz.fin();
  await d.cartel(null); await dormir(400);

  // 1 — Resumen
  await d.texto('Tu ganancia del mes, en el <b>Resumen</b>', 1); voz.decir('1');
  const partes = ['Incentivos por recomendación', 'Ganancia estimada en reservas asistidas'].map(tarjetaDe);
  await d.resaltar(page.getByText(/^Tu ganancia de/).first().locator('xpath=ancestor::div[contains(@class,"rounded-2xl")][1]')); await dormir(400);
  await voz.fin();
  await d.quitar();
  await explicar('1x', partes, {
    titulo: 'De qué se compone',
    items: ['<b>Incentivos por recomendación:</b> ventas online', '<b>Reservas asistidas:</b> las que cobrás en efectivo, si tu cuenta lo tiene'],
  }, 'abajo');

  // 2 — Venta online: el catálogo
  await d.texto('<b>Online:</b> nosotros cobramos, te liquidamos', 2); voz.decir('2');
  await irA('Catálogo', 'Catálogo de Shows');
  const aviso = page.getByText(/Tu incentivo online/).first();
  if (!(await aviso.isVisible().catch(() => false))) {
    await d.tocar(page.getByRole('button').filter({ hasText: /Señor Tango/ }).first()).catch(() => {});
    await dormir(600);
  }
  await voz.fin();
  await explicar('2x', page.getByText(/Tu incentivo online/).first(), {
    titulo: 'Tu incentivo online',
    items: ['Un <b>porcentaje del servicio</b>', '<b>Sin el traslado</b>', 'Puede <b>variar</b> según el servicio'],
  }, 'abajo');

  // 3 — Efectivo: el neto a rendir
  await d.texto('<b>Efectivo:</b> te quedás con tu parte', 3); voz.decir('3');
  const lr = page.getByRole('link', { name: 'Resumen' }).first();
  await d.resaltar(lr); await dormir(400); await d.tocar(lr); await d.quitar();
  await page.getByText('Tenés neto pendiente de rendir').waitFor({ timeout: 15000 }); await dormir(600);
  const rendir = page.getByText('Tenés neto pendiente de rendir').locator('xpath=ancestor::div[contains(@class,"rounded")][1]');
  await d.mover(rendir, 700);
  await voz.fin();
  await explicar('3x', rendir, {
    titulo: 'Venta en efectivo',
    items: ['El pasajero te paga <b>a vos</b>', 'Tu ganancia: <b>lo que cobrás menos el neto</b>', 'El neto se <b>rinde</b> a Tango QR', 'En el Resumen es <b>estimada</b>: usa el precio sugerido'],
  }, 'abajo');

  // 4 — Mi cuenta
  await d.texto('Cada pago, en <b>Mi cuenta</b>', 4); voz.decir('4');
  await irA('Mi cuenta', 'Mi cuenta');
  await dormir(500);
  await voz.fin();

  // 5 — Cierre
  await d.texto(null); await dormir(300);
  await d.cartel({ logo: true, kicker: 'Resumiendo', titulo: 'Online te liquidamos', texto: 'En efectivo, te quedás con tu parte' });
  voz.decir('5'); await voz.fin(); await dormir(2500);

  await grab.detener();
  const pista = join(SALIDA, '_voz-ganancias', 'pista.wav');
  voz.pista(pista);
  const r = grab.montar(join(SALIDA, boceto ? 'ganancias-boceto.mp4' : 'ganancias-malena.mp4'), pista);
  decir(`Video listo: ${r.cuadros} cuadros, ${r.segundos.toFixed(1)} s`);
} catch (e) {
  await page.screenshot({ path: join(SALIDA, 'error-ganancias.png') }).catch(() => {});
  decir('ERROR: ' + (e as Error).message.split('\n').slice(0, 6).join(' | '));
  await grab.detener().catch(() => {});
}
await cerrar();
