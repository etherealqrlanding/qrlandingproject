// Video 2 — «Compartí tu QR y tu alias» (portal del recomendador). Ver videos/ESTILO.md.
// Desde api/:  npx tsx ../videos/qr/grabar.mts   (BOCETO=1 para revisar rápido; SIN_BUILD=1 reutiliza la web compilada)
import { join } from 'node:path';
import { crearRecomendador, abrirNavegador, entrarComoRecomendador, SITIO, cerrar, dormir, decir, RAIZ } from '../lib/entorno.mts';
import { prepararDirector, director } from '../lib/director.mts';
import { Grabadora } from '../lib/grabadora.mts';
import { Voz } from '../lib/voz.mts';
import { escaneosEjemplo } from '../lib/datos.mts';
import { FRASES, AJUSTES } from './frases.mts';

const SALIDA = join(RAIZ, 'videos', 'salida');
const vendedor = await crearRecomendador('Hotel Demo - Recepción');
const { ctx, page } = await abrirNavegador();
await prepararDirector(ctx);
const d = director(page);
const boceto = !!process.env.BOCETO;
const grab = new Grabadora(page, join(SALIDA, '_cuadros-qr'), boceto ? 960 : 1920, boceto ? 540 : 1080);
const voz = new Voz(join(SALIDA, '_voz-qr'));
await voz.preparar(FRASES, AJUSTES);

async function explicar(id: string, locs: any, tarjeta: { titulo: string; items: string[] }, lado: 'der' | 'izq' | 'abajo' = 'der') {
  await d.nota(locs, tarjeta, lado);
  voz.decir(id); await voz.fin();
  await d.quitar(); await dormir(300);
}

try {
  await escaneosEjemplo(page);
  await entrarComoRecomendador(page);
  await page.goto(`${SITIO}/seller`);
  await page.getByText('Tu perfil de recomendador').waitFor();
  await page.waitForFunction(() => [...document.images].every((i) => i.complete && i.naturalWidth > 0), null, { timeout: 15000 }).catch(() => {});
  await dormir(800);
  await d.cartel({ instante: true, logo: true, kicker: 'Portal de recomendadores', titulo: 'Compartí tu QR y tu alias', texto: 'Para que cada reserva quede a tu nombre' });
  await dormir(300);
  await grab.iniciar();
  await dormir(300); voz.marcarInicio(grab.primerCuadro);
  voz.decir('0'); await voz.fin();
  await d.cartel(null); await dormir(400);

  // 1 — Alias
  await d.texto('Tu <b>alias</b> está arriba, en tu Resumen', 1); voz.decir('1');
  const alias = page.locator('span').filter({ hasText: /^Alias\s/ }).first();
  await d.mover(alias, 700);
  await voz.fin();
  await explicar('1x', alias, {
    titulo: 'Tu alias',
    items: ['Dos palabras con un <b>punto</b>', 'El cliente entra a <b>tangoqr.net/tu.alias</b>', 'Si cambia, el <b>anterior sigue funcionando</b>'],
  }, 'abajo');

  // El perfil está al final de la página: con margen abajo, el subtítulo no tapa el link del catálogo ni los botones del QR.
  await page.addStyleTag({ content: 'main { padding-bottom: 300px !important; }' });

  // 2 — Link de referido
  await d.texto('Tu <b>link de referido</b>: tocá Compartir', 2); voz.decir('2');
  const cajaLink = page.getByText('Tu link de referido', { exact: true }).locator('xpath=..');
  await d.resaltar(cajaLink); await dormir(500);
  const compartir = cajaLink.getByRole('button', { name: 'Compartir' });
  await d.tocar(compartir); await d.quitar(); await dormir(300);
  await voz.fin();
  await explicar('2x', cajaLink, {
    titulo: 'Link de referido',
    items: ['Compartilo por <b>WhatsApp</b> o copialo', 'La venta queda <b>a tu nombre</b>', 'Se recuerda <b>30 días</b> en el navegador del cliente'],
  }, 'izq');
  await d.tocar(compartir); await dormir(300); // cierra las opciones

  // 3 — Catálogo completo
  await d.texto('Y el <b>catálogo completo</b> de shows', 3); voz.decir('3');
  await d.resaltar(page.getByText('Catálogo completo de shows', { exact: true }).locator('xpath=..'));
  await voz.fin(); await d.quitar();

  // 4 — QR
  await d.texto('Tu <b>QR</b>: descargalo para imprimirlo', 4); voz.decir('4');
  const bloqueQr = page.getByText('Tu QR', { exact: true }).locator('xpath=..');
  await d.resaltar(bloqueQr); await dormir(500);
  await d.tocar(page.getByRole('button', { name: /Descargar QR/ })); await dormir(500);
  await d.tocar(page.getByRole('button', { name: /Copiar link/ })); await dormir(300);
  await d.quitar();
  await voz.fin();
  await explicar('4x', bloqueQr, {
    titulo: 'Tu QR',
    items: ['<b>Descargar QR:</b> imagen lista para imprimir', 'No cambia nunca: un impreso <b>sirve siempre</b>', 'También podés <b>mostrarlo en pantalla</b>'],
  }, 'izq');

  // 4b — Escaneos
  await d.texto('<b>Escaneos de tu QR</b>: cuántas veces lo usaron', 4); voz.decir('4b');
  const escaneos = page.getByRole('region', { name: 'Escaneos de tu QR' });
  await d.resaltar(escaneos); await dormir(1300);
  await d.tocar(escaneos.getByRole('button', { name: '30 días' })); await dormir(900);
  await d.quitar();
  await d.tocar(escaneos.getByRole('button', { name: 'Elegir días' })); await dormir(1300);
  await page.keyboard.press('Escape');
  await voz.fin();

  // 5 — Lo que ve el pasajero
  await d.texto('Así lo ve tu <b>pasajero</b>', 5); voz.decir('5');
  await page.goto(`${SITIO}/${vendedor.alias}`);
  const explorar = page.getByRole('button', { name: /Explorar experiencias/ });
  await explorar.waitFor({ timeout: 15000 });
  await d.texto('Así lo ve tu <b>pasajero</b>', 5);
  await dormir(600);
  await voz.fin();
  await explicar('5x', explorar, {
    titulo: 'Qué ve el pasajero',
    items: ['Una <b>bienvenida</b> y el catálogo para reservar', 'La venta queda <b>a tu nombre</b>', 'La seguís desde <b>Órdenes</b>'],
  }, 'izq');

  // 6 — Cierre
  await d.texto(null); await dormir(300);
  await d.cartel({ logo: true, kicker: 'Así de simple', titulo: 'Compartí y vendé', texto: 'Tu QR y tu alias, siempre a tu nombre' });
  voz.decir('6'); await voz.fin(); await dormir(2500);

  await grab.detener();
  const pista = join(SALIDA, '_voz-qr', 'pista.wav');
  voz.pista(pista);
  const r = grab.montar(join(SALIDA, boceto ? 'qr-boceto.mp4' : 'qr-malena.mp4'), pista);
  decir(`Video listo: ${r.cuadros} cuadros, ${r.segundos.toFixed(1)} s`);
} catch (e) {
  await page.screenshot({ path: join(SALIDA, 'error-qr.png') }).catch(() => {});
  decir('ERROR: ' + (e as Error).message.split('\n').slice(0, 6).join(' | '));
  await grab.detener().catch(() => {});
}
await cerrar();
