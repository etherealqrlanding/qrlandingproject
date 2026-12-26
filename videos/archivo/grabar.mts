// Video «Tu Archivo» — portal del recomendador. Ver videos/ESTILO.md.
// Desde api/:  npx tsx ../videos/archivo/grabar.mts   (BOCETO=1 para revisar rápido; SIN_BUILD=1 reutiliza la web compilada)
import { join } from 'node:path';
import { crearRecomendador, abrirNavegador, entrarComoRecomendador, SITIO, cerrar, dormir, decir, RAIZ } from '../lib/entorno.mts';
import { prepararDirector, director } from '../lib/director.mts';
import { Grabadora } from '../lib/grabadora.mts';
import { Voz } from '../lib/voz.mts';
import { reservaEjemplo, archivadaEjemplo } from '../lib/datos.mts';
import { FRASES, AJUSTES } from './frases.mts';

const SALIDA = join(RAIZ, 'videos', 'salida');
await crearRecomendador('Hotel Demo - Recepción');
const { ctx, page } = await abrirNavegador();
await prepararDirector(ctx);
const d = director(page);
const boceto = !!process.env.BOCETO;
const grab = new Grabadora(page, join(SALIDA, '_cuadros-archivo'), boceto ? 960 : 1920, boceto ? 540 : 1080);
const voz = new Voz(join(SALIDA, '_voz-archivo'));
await voz.preparar(FRASES, AJUSTES);

async function explicar(id: string, locs: any, tarjeta: { titulo: string; items: string[] }, lado: 'der' | 'izq' | 'abajo' = 'der') {
  await d.nota(locs, tarjeta, lado);
  voz.decir(id); await voz.fin();
  await d.quitar(); await dormir(300);
}

try {
  // Dos canceladas archivadas, una rendida (entra sola al Archivo) y una cobrada que sigue en Órdenes.
  await archivadaEjemplo(await reservaEjemplo('Pablo Giménez', 2, 14, 'pendiente', 6), 6);
  await archivadaEjemplo(await reservaEjemplo('Lucía Fernández', 2, 12, 'pendiente', 1), 1);
  await reservaEjemplo('Sofía Ramos', 2, 6, 'rendida', 3);
  await reservaEjemplo('Carlos Méndez', 3, 9, 'cobrada', 2);

  await entrarComoRecomendador(page);
  await page.goto(`${SITIO}/seller`);
  await page.getByText('Tu perfil de recomendador').waitFor(); await dormir(900);
  await d.cartel({ instante: true, logo: true, kicker: 'Portal de recomendadores', titulo: 'Tu Archivo', texto: 'Tu historial, siempre a mano' });
  await dormir(300);
  await grab.iniciar();
  await dormir(300); voz.marcarInicio(grab.primerCuadro);
  voz.decir('0'); await voz.fin();
  await d.cartel(null); await dormir(400);

  // 1 — Qué es el Archivo
  await d.texto('El <b>Archivo</b> guarda tus órdenes terminadas', 1); voz.decir('1');
  const menu = page.getByRole('link', { name: 'Archivo' }).first();
  await d.resaltar(menu); await dormir(400);
  await d.tocar(menu); await d.quitar();
  await page.getByRole('heading', { name: 'Archivo', exact: true }).waitFor({ timeout: 15000 });
  await page.getByText('Lucía Fernández').first().waitFor({ timeout: 15000 }); await dormir(600);
  await voz.fin();
  await explicar('1x', page.getByRole('heading', { name: 'Archivo', exact: true }), {
    titulo: 'Cómo llegan al Archivo',
    items: ['Canceladas, vencidas o reintegradas: <b>solas</b>, tras unos días', 'O las <b>archivás vos</b>, desde Órdenes', '<b>Nada se borra</b>'],
  }, 'abajo');

  // 2 — Filtros
  await d.texto('Filtrá por <b>tipo</b> y por <b>fechas</b>', 2); voz.decir('2');
  const canceladas = page.getByRole('tab', { name: 'Canceladas' }).first();
  await d.resaltar([canceladas, page.getByText('Rango de fechas').first()]).catch(() => {});
  await dormir(500);
  await d.tocar(canceladas); await dormir(900);
  await d.tocar(page.getByRole('tab', { name: 'Todas' }).first()); await d.quitar();
  await dormir(500);
  await voz.fin();

  // 3 — Detalle y restaurar
  await d.texto('Si fue un error, <b>restaurala</b>', 3); voz.decir('3');
  const fila = page.getByText('Lucía Fernández').first();
  await d.tocar(fila); await dormir(700);
  const restaurar = page.getByRole('button', { name: /Restaurar a Órdenes/ }).first();
  await restaurar.waitFor({ timeout: 10000 });
  await restaurar.evaluate((el) => el.scrollIntoView({ block: 'center' })); await dormir(700);
  await d.resaltar(restaurar); await dormir(1200);
  await voz.fin();
  await d.tocar(restaurar); await d.quitar(); await dormir(1700);
  // El cartel de confirmación queda justo sobre el botón CSV: se cierra antes de señalarlo.
  await page.locator('.animate-toast-in button').last().evaluate((b: HTMLElement) => b.click()).catch(() => {}); await dormir(300);

  // 4 — CSV
  await d.texto('Descargá tu archivo en <b>CSV</b>', 4); voz.decir('4');
  const csv = page.getByRole('button', { name: /CSV/ }).first();
  await d.resaltar(csv); await dormir(500);
  await d.mover(csv, 600);
  await voz.fin(); await d.quitar();

  // 5 — Cierre
  await d.texto(null); await dormir(300);
  await d.cartel({ logo: true, kicker: 'Así de simple', titulo: 'Nada se pierde', texto: 'Tu historial, siempre a mano' });
  voz.decir('5'); await voz.fin(); await dormir(2500);

  await grab.detener();
  const pista = join(SALIDA, '_voz-archivo', 'pista.wav');
  voz.pista(pista);
  const r = grab.montar(join(SALIDA, boceto ? 'archivo-boceto.mp4' : 'archivo-malena.mp4'), pista);
  decir(`Video listo: ${r.cuadros} cuadros, ${r.segundos.toFixed(1)} s`);
} catch (e) {
  await page.screenshot({ path: join(SALIDA, 'error-archivo.png') }).catch(() => {});
  decir('ERROR: ' + (e as Error).message.split('\n').slice(0, 6).join(' | '));
  await grab.detener().catch(() => {});
}
await cerrar();
