// Video «Qué ves en Configuración» — portal del recomendador. Ver videos/ESTILO.md.
// Sin valores concretos en la voz ni en las tarjetas (los define el equipo y cambian).
// Desde api/:  npx tsx ../videos/configuracion/grabar.mts   (BOCETO=1 para revisar rápido; SIN_BUILD=1 reutiliza la web compilada)
import { join } from 'node:path';
import { settings, crearRecomendador, abrirNavegador, entrarComoRecomendador, SITIO, cerrar, dormir, decir, RAIZ } from '../lib/entorno.mts';
import { prepararDirector, director } from '../lib/director.mts';
import { Grabadora } from '../lib/grabadora.mts';
import { Voz } from '../lib/voz.mts';
import { FRASES, AJUSTES } from './frases.mts';

const SALIDA = join(RAIZ, 'videos', 'salida');
await crearRecomendador('Hotel Demo - Recepción');
const { ctx, page } = await abrirNavegador();
await prepararDirector(ctx);
const d = director(page);
const boceto = !!process.env.BOCETO;
const grab = new Grabadora(page, join(SALIDA, '_cuadros-configuracion'), boceto ? 960 : 1920, boceto ? 540 : 1080);
const voz = new Voz(join(SALIDA, '_voz-configuracion'));
await voz.preparar(FRASES, AJUSTES);

async function explicar(id: string, locs: any, tarjeta: { titulo: string; items: string[] }, lado: 'der' | 'izq' | 'abajo' = 'der') {
  await d.nota(locs, tarjeta, lado);
  voz.decir(id); await voz.fin();
  await d.quitar(); await dormir(300);
}
const tarjetaDe = (etiqueta: string) => page.getByText(etiqueta, { exact: true }).first().locator('xpath=ancestor::div[contains(@class,"rounded")][1]');

try {
  // Valores de ejemplo solo para esta grabación (base local); al final se dejan como estaban.
  await settings.setModifyWindow(24); await settings.setCancelWindow(24); await settings.setSameDayCutoff('18:00');
  await entrarComoRecomendador(page);
  await page.goto(`${SITIO}/seller`);
  await page.getByText('Tu perfil de recomendador').waitFor(); await dormir(900);
  await d.cartel({ instante: true, logo: true, kicker: 'Portal de recomendadores', titulo: 'Qué ves en Configuración', texto: 'Los valores que afectan tus reservas' });
  await dormir(300);
  await grab.iniciar();
  await dormir(300); voz.marcarInicio(grab.primerCuadro);
  voz.decir('0'); await voz.fin();
  await d.cartel(null); await dormir(400);

  // 1 — Entrar a Configuración
  await d.texto('<b>Configuración</b>: lo que define el equipo', 1); voz.decir('1');
  const menu = page.getByRole('link', { name: 'Configuración' }).first();
  await d.resaltar(menu); await dormir(400);
  await d.tocar(menu); await d.quitar();
  await page.getByText('Tipo de cambio', { exact: true }).waitFor({ timeout: 15000 }); await dormir(600);
  await voz.fin();

  // 2 — Tipo de cambio
  await d.texto('El <b>tipo de cambio</b>', 2); voz.decir('2');
  const cambio = tarjetaDe('Tipo de cambio');
  await d.mover(cambio, 700);
  await voz.fin();
  await explicar('2x', cambio, {
    titulo: 'Tipo de cambio',
    items: ['Es el dólar con el que <b>se cobra</b>', 'Con él se calcula <b>tu incentivo</b>', 'Se actualiza <b>solo</b> o lo fija el equipo'],
  }, 'abajo');

  // 3 — Ventanas para modificar y cancelar
  await d.texto('<b>Anticipación mínima</b> para modificar y cancelar', 3); voz.decir('3');
  const ventanas = [tarjetaDe('Anticipación mínima para modificar'), tarjetaDe('Anticipación mínima para cancelar')];
  await d.mover(ventanas[0], 700);
  await voz.fin();
  await explicar('3x', ventanas, {
    titulo: 'Anticipación mínima',
    items: ['Si falta <b>menos que ese tiempo</b>, ya no se puede modificar ni cancelar', '<b>Hacelo con tiempo</b>: pasada la anticipación no hay vuelta'],
  }, 'abajo');

  // 4 — Archivado automático y horario límite
  await d.texto('<b>Archivado</b> y <b>horario límite</b>', 4); voz.decir('4');
  const otros = [tarjetaDe('Archivado automático'), tarjetaDe('Horario límite de reservas')];
  await d.mover(otros[0], 700);
  await voz.fin();
  await explicar('4x', otros, {
    titulo: 'Archivo y horario',
    items: ['Pasada la <b>hora límite</b>, no se cargan reservas para hoy', 'Las reservas cerradas pasan <b>solas al Archivo</b>'],
  }, 'abajo');

  // 5 — Cupo por fecha
  await d.texto('El <b>cupo por fecha</b>', 5); voz.decir('5');
  const cupo = page.getByRole('heading', { name: /Cupo por fecha/ });
  await cupo.scrollIntoViewIfNeeded(); await dormir(900);
  await d.resaltar(cupo.locator('xpath=ancestor::section[1]')); await dormir(600);
  await voz.fin(); await d.quitar();

  // 6 — Cierre
  await d.texto(null); await dormir(300);
  await d.cartel({ logo: true, kicker: 'Un consejo', titulo: 'Dale una mirada', texto: 'Te evita sorpresas al vender' });
  voz.decir('6'); await voz.fin(); await dormir(2500);

  await grab.detener();
  const pista = join(SALIDA, '_voz-configuracion', 'pista.wav');
  voz.pista(pista);
  const r = grab.montar(join(SALIDA, boceto ? 'configuracion-boceto.mp4' : 'configuracion-malena.mp4'), pista);
  decir(`Video listo: ${r.cuadros} cuadros, ${r.segundos.toFixed(1)} s`);
} catch (e) {
  await page.screenshot({ path: join(SALIDA, 'error-configuracion.png') }).catch(() => {});
  decir('ERROR: ' + (e as Error).message.split('\n').slice(0, 6).join(' | '));
  await grab.detener().catch(() => {});
}
await settings.setModifyWindow(null).catch(() => {}); await settings.setCancelWindow(null).catch(() => {}); await settings.setSameDayCutoff(null).catch(() => {});
await cerrar();
