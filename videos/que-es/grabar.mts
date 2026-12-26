// Video «¿Qué es Tango QR?» — pantallazo general del portal. Ver videos/ESTILO.md.
// Desde api/:  npx tsx ../videos/que-es/grabar.mts   (BOCETO=1 para revisar rápido; SIN_BUILD=1 reutiliza la web compilada)
import { join } from 'node:path';
import { crearRecomendador, abrirNavegador, entrarComoRecomendador, SITIO, cerrar, dormir, decir, RAIZ } from '../lib/entorno.mts';
import { prepararDirector, director } from '../lib/director.mts';
import { Grabadora } from '../lib/grabadora.mts';
import { Voz } from '../lib/voz.mts';
import { reservaEjemplo, ventaOnlineEjemplo, escaneosEjemplo } from '../lib/datos.mts';
import { FRASES, AJUSTES } from './frases.mts';

const SALIDA = join(RAIZ, 'videos', 'salida');
await crearRecomendador('Hotel Demo - Recepción');
const { ctx, page } = await abrirNavegador();
await prepararDirector(ctx);
const d = director(page);
const boceto = !!process.env.BOCETO;
const grab = new Grabadora(page, join(SALIDA, '_cuadros-que-es'), boceto ? 960 : 1920, boceto ? 540 : 1080);
const voz = new Voz(join(SALIDA, '_voz-que-es'));
await voz.preparar(FRASES, AJUSTES);

async function explicar(id: string, locs: any, tarjeta: { titulo: string; items: string[] }, lado: 'der' | 'izq' | 'abajo' = 'der') {
  await d.nota(locs, tarjeta, lado);
  voz.decir(id); await voz.fin();
  await d.quitar(); await dormir(300);
}

/** Toca un ítem del menú lateral y espera el título de la pantalla. */
async function irA(nombre: string | RegExp, titulo: string) {
  const link = page.getByRole('link', { name: nombre }).first();
  await d.resaltar(link); await dormir(400);
  await d.tocar(link); await d.quitar();
  await page.getByRole('heading', { name: titulo, exact: true }).waitFor({ timeout: 15000 });
  await page.waitForFunction(() => [...document.images].every((i) => i.complete), null, { timeout: 10000 }).catch(() => {});
  await dormir(500);
}

try {
  // Datos de ejemplo para que Resumen, Órdenes y Mi cuenta se vean con vida.
  await reservaEjemplo('Lucía Fernández', 2, 12, 'pendiente', 1);
  await reservaEjemplo('Carlos Méndez', 3, 9, 'cobrada', 2);
  await ventaOnlineEjemplo(await reservaEjemplo('Martín Silva', 2, 15, 'cobrada', 4), true);
  await ventaOnlineEjemplo(await reservaEjemplo('Ana Torres', 2, 18, 'cobrada', 5), false);

  await escaneosEjemplo(page);
  await entrarComoRecomendador(page);
  await page.goto(`${SITIO}/seller`);
  await page.getByText('Tu perfil de recomendador').waitFor();
  await page.waitForFunction(() => [...document.images].every((i) => i.complete && i.naturalWidth > 0), null, { timeout: 15000 }).catch(() => {});
  await dormir(800);
  await d.cartel({ instante: true, logo: true, kicker: 'Portal de recomendadores', titulo: '¿Qué es Tango QR?', texto: 'Un pantallazo de cómo funciona y qué vas a encontrar' });
  await dormir(300);
  await grab.iniciar();
  await dormir(300); voz.marcarInicio(grab.primerCuadro);
  voz.decir('0'); await voz.fin();
  await d.cartel(null); await dormir(400);

  // 1 — Qué es y cómo funciona
  await d.texto('<b>Vos recomendás</b>, tus pasajeros reservan', 1); voz.decir('1');
  const saludo = page.getByRole('heading', { level: 1 }).first();
  await d.mover(saludo, 700);
  await voz.fin();
  await explicar('1x', saludo, {
    titulo: 'Cómo funciona',
    items: ['Compartís tu <b>QR o tu alias</b>', 'El pasajero <b>elige y reserva</b>', 'La venta queda <b>a tu nombre</b> y ganás'],
  }, 'abajo');

  // 2 — Catálogo
  await d.texto('El <b>Catálogo</b> de casas y servicios', 2); voz.decir('2');
  await irA('Catálogo', 'Catálogo de Shows');
  await voz.fin();

  // 3 — Nueva reserva
  await d.texto('<b>Nueva Reserva</b> para un pasajero', 3); voz.decir('3');
  await irA('Nueva Reserva', 'Nueva Reserva');
  await voz.fin();

  // 4 — Órdenes
  await d.texto('Tus ventas en <b>Órdenes</b>', 4); voz.decir('4');
  await irA('Órdenes', 'Órdenes');
  await page.locator('tbody tr').first().waitFor(); await dormir(400);
  await voz.fin();

  // 5 — Mi cuenta
  await d.texto('Lo que cobrás, en <b>Mi cuenta</b>', 5); voz.decir('5');
  await irA('Mi cuenta', 'Mi cuenta');
  await voz.fin();

  // 6 — Notificaciones
  await d.texto('Cada novedad, en <b>Notificaciones</b>', 6); voz.decir('6');
  await irA(/Notificaciones/, 'Notificaciones');
  await voz.fin();

  // 7 — Guía y Ayuda
  await d.texto('La <b>Guía</b> y la <b>Ayuda</b>', 7); voz.decir('7');
  await irA('Guía', 'Guía');
  await dormir(500);
  await irA('Ayuda', 'Ayuda');
  await voz.fin();

  // 8 — Cierre
  await d.texto(null); await dormir(300);
  await d.cartel({ logo: true, kicker: 'Tango QR', titulo: 'Vos recomendás', texto: 'Nosotros nos ocupamos del resto' });
  voz.decir('8'); await voz.fin(); await dormir(2500);

  await grab.detener();
  const pista = join(SALIDA, '_voz-que-es', 'pista.wav');
  voz.pista(pista);
  const r = grab.montar(join(SALIDA, boceto ? 'que-es-boceto.mp4' : 'que-es-malena.mp4'), pista);
  decir(`Video listo: ${r.cuadros} cuadros, ${r.segundos.toFixed(1)} s`);
} catch (e) {
  await page.screenshot({ path: join(SALIDA, 'error-que-es.png') }).catch(() => {});
  decir('ERROR: ' + (e as Error).message.split('\n').slice(0, 6).join(' | '));
  await grab.detener().catch(() => {});
}
await cerrar();
