// Video «Modificá una reserva en efectivo» (portal del recomendador). Ver videos/ESTILO.md.
// Desde api/:  npx tsx ../videos/modificar/grabar.mts   (BOCETO=1 para revisar rápido; SIN_BUILD=1 reutiliza la web compilada)
import { join } from 'node:path';
import { crearRecomendador, abrirNavegador, entrarComoRecomendador, SITIO, cerrar, dormir, decir, RAIZ } from '../lib/entorno.mts';
import { prepararDirector, director } from '../lib/director.mts';
import { Grabadora } from '../lib/grabadora.mts';
import { Voz } from '../lib/voz.mts';
import { reservaEjemplo } from '../lib/datos.mts';
import { FRASES, AJUSTES } from './frases.mts';

const SALIDA = join(RAIZ, 'videos', 'salida');
await crearRecomendador('Hotel Demo - Recepción');
const { ctx, page } = await abrirNavegador();
await prepararDirector(ctx);
const d = director(page);
const boceto = !!process.env.BOCETO;
const grab = new Grabadora(page, join(SALIDA, '_cuadros-modificar'), boceto ? 960 : 1920, boceto ? 540 : 1080);
const voz = new Voz(join(SALIDA, '_voz-modificar'));
await voz.preparar(FRASES, AJUSTES);

async function explicar(id: string, locs: any, tarjeta: { titulo: string; items: string[] }, lado: 'der' | 'izq' | 'abajo' = 'der') {
  await d.nota(locs, tarjeta, lado);
  voz.decir(id); await voz.fin();
  await d.quitar(); await dormir(300);
}

try {
  // Una venta en efectivo ya cobrada (3 adultos): se le quita un pasajero y después se suma otro.
  await reservaEjemplo('Carlos Méndez', 3, 9, 'cobrada', 1);

  await entrarComoRecomendador(page);
  await page.goto(`${SITIO}/seller`);
  await page.getByText('Tu perfil de recomendador').waitFor(); await dormir(900);
  await d.cartel({ instante: true, logo: true, kicker: 'Portal de recomendadores', titulo: 'Modificá una reserva en efectivo', texto: 'Pasajeros, traslado o fecha, paso a paso' });
  await dormir(300);
  await grab.iniciar();
  await dormir(300); voz.marcarInicio(grab.primerCuadro);
  voz.decir('0'); await voz.fin();
  await d.cartel(null); await dormir(400);

  // 1 — Abrir la venta
  await d.texto('Abrí la venta desde <b>Órdenes</b>', 1); voz.decir('1');
  const menuOrdenes = page.getByRole('link', { name: 'Órdenes' });
  await d.resaltar(menuOrdenes); await dormir(400);
  await d.tocar(menuOrdenes); await d.quitar();
  const fila = page.locator('tbody tr', { hasText: 'Carlos Méndez' });
  await fila.waitFor(); await dormir(400);
  await d.tocar(fila); await dormir(700);
  await voz.fin();

  // 2 — Botón Modificar
  await d.texto('Tocá <b>Modificar</b>', 2); voz.decir('2');
  const botonModificar = page.getByRole('button', { name: /^Modificar/ }).filter({ visible: true }).first();
  await d.resaltar(botonModificar); await dormir(600); await d.quitar();
  await voz.fin();
  await explicar('2x', botonModificar, {
    titulo: 'Cuándo se puede',
    items: ['Antes del show y con la <b>anticipación mínima</b>', 'Antes de <b>rendir el neto</b>', 'Solo ventas en <b>efectivo</b>: las online las gestiona el administrador'],
  }, 'izq');
  await d.tocar(botonModificar);
  const modal = page.locator('div.fixed', { has: page.getByText('Modificar reserva', { exact: true }) }).last();
  await modal.getByText('Fecha del servicio', { exact: true }).waitFor(); await dormir(700);

  // 3 — Qué se puede cambiar
  await d.texto('Elegí qué cambiar: <b>fecha</b>, <b>pasajeros</b> o <b>traslado</b>', 3); voz.decir('3');
  const columnaCambios = modal.getByText('Fecha del servicio', { exact: true }).locator('xpath=ancestor::div[contains(@class,"space-y-5")][1]');
  await d.resaltar(columnaCambios, undefined, 'der'); await dormir(600);
  await voz.fin(); await d.quitar();

  // 4 — Quitar un pasajero
  await d.texto('Por ejemplo, quitamos <b>un pasajero</b>', 4); voz.decir('4');
  const menos = modal.getByText('Adultos', { exact: true }).locator('xpath=following-sibling::div[1]').getByRole('button', { name: 'menos' });
  await d.tocar(menos); await dormir(700);
  await voz.fin();
  const resumen = modal.getByText('Nuevo total', { exact: false }).first().locator('xpath=ancestor::div[contains(@class,"rounded-lg")][1]');
  await explicar('4x', resumen, {
    titulo: 'Qué pasa con la plata',
    items: ['Ya cobrada: <b>devolvés la diferencia</b> en efectivo', 'Sin cobrar: <b>solo baja lo que falta</b>', 'Siempre con los <b>precios de la reserva original</b>'],
  }, 'izq');

  // 5 — Avisar y confirmar
  await d.texto('Elegí si avisás al <b>pasajero</b> y confirmá', 5); voz.decir('5');
  const aviso = modal.getByText('Notificar por email al cliente');
  await d.resaltar(aviso); await dormir(800); await d.quitar();
  const confirmar = modal.locator('button.btn-primary').last();
  await d.tocar(confirmar);
  await modal.waitFor({ state: 'hidden' });
  await voz.fin();

  // 6 — Listo
  await d.texto('Listo: la reserva queda <b>actualizada</b> y figura en el historial', 6); voz.decir('6');
  await dormir(1200); await voz.fin();

  // 7 — Sumar un pasajero
  await d.texto('Ahora, sumamos <b>un pasajero</b>', 7); voz.decir('7');
  if (!(await botonModificar.isVisible().catch(() => false))) await d.tocar(fila);
  await d.tocar(botonModificar);
  await modal.getByText('Fecha del servicio', { exact: true }).waitFor(); await dormir(500);
  const mas = modal.getByText('Adultos', { exact: true }).locator('xpath=following-sibling::div[1]').getByRole('button', { name: 'más' });
  await d.tocar(mas); await dormir(500);
  await voz.fin();

  // 8 — Ampliación pendiente
  await d.texto('Se registra una <b>ampliación pendiente de cobro</b>', 8); voz.decir('8');
  await d.resaltar(resumen, undefined, 'izq'); await dormir(900);
  await voz.fin();
  await explicar('8x', resumen, {
    titulo: 'Ampliación pendiente',
    items: ['Se cobra <b>aparte</b> de la reserva original', 'Vence a las <b>12 horas</b>', 'Con una ampliación pendiente <b>no se puede volver a modificar</b>'],
  }, 'izq');
  await d.tocar(modal.locator('button.btn-primary').last());
  await modal.waitFor({ state: 'hidden' });

  // 9 — Cobrar la ampliación
  await d.texto('Cuando recibas el dinero, confirmá el <b>cobro de la ampliación</b>', 9); voz.decir('9');
  if (!(await page.getByRole('button', { name: /Confirmar cobro de ampliación|Confirmar cobro/ }).filter({ visible: true }).first().isVisible().catch(() => false))) await d.tocar(fila);
  const cobrarAmpliacion = page.getByRole('button', { name: /Confirmar cobro/ }).filter({ visible: true }).first();
  await cobrarAmpliacion.waitFor(); await d.resaltar(cobrarAmpliacion); await dormir(900);
  await voz.fin(); await d.quitar();

  // 10 — Cierre
  await d.texto(null); await dormir(300);
  await d.cartel({ logo: true, kicker: 'Así de simple', titulo: 'Modificá cuando lo necesites', texto: 'La reserva siempre queda al día' });
  voz.decir('10'); await voz.fin(); await dormir(2500);

  await grab.detener();
  const pista = join(SALIDA, '_voz-modificar', 'pista.wav');
  voz.pista(pista);
  const r = grab.montar(join(SALIDA, boceto ? 'modificar-boceto.mp4' : 'modificar-malena.mp4'), pista);
  decir(`Video listo: ${r.cuadros} cuadros, ${r.segundos.toFixed(1)} s`);
} catch (e) {
  await page.screenshot({ path: join(SALIDA, 'error-modificar.png') }).catch(() => {});
  decir('ERROR: ' + (e as Error).message.split('\n').slice(0, 6).join(' | '));
  await grab.detener().catch(() => {});
}
await cerrar();
