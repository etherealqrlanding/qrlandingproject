// Video «Cancelá una reserva en efectivo» (portal del recomendador). Ver videos/ESTILO.md.
// Desde api/:  npx tsx ../videos/cancelar/grabar.mts   (BOCETO=1 para revisar rápido; SIN_BUILD=1 reutiliza la web compilada)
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
const grab = new Grabadora(page, join(SALIDA, '_cuadros-cancelar'), boceto ? 960 : 1920, boceto ? 540 : 1080);
const voz = new Voz(join(SALIDA, '_voz-cancelar'));
await voz.preparar(FRASES, AJUSTES);

async function explicar(id: string, locs: any, tarjeta: { titulo: string; items: string[] }, lado: 'der' | 'izq' | 'abajo' = 'der') {
  await d.nota(locs, tarjeta, lado);
  voz.decir(id); await voz.fin();
  await d.quitar(); await dormir(300);
}

try {
  // Una venta en efectivo ya cobrada (se cancela) y otra ya rendida (no se puede cancelar).
  await reservaEjemplo('Lucía Fernández', 2, 12, 'cobrada', 1);
  await reservaEjemplo('Sofía Ramos', 2, 6, 'rendida', 2);

  await entrarComoRecomendador(page);
  await page.goto(`${SITIO}/seller`);
  await page.getByText('Tu perfil de recomendador').waitFor(); await dormir(900);
  await d.cartel({ instante: true, logo: true, kicker: 'Portal de recomendadores', titulo: 'Cancelá una reserva en efectivo', texto: 'Y qué pasa con el pasajero' });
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
  const fila = page.locator('tbody tr', { hasText: 'Lucía Fernández' });
  await fila.waitFor(); await dormir(400);
  await d.tocar(fila); await dormir(700);
  await voz.fin();

  // 2 — Botón Cancelar
  await d.texto('Tocá <b>Cancelar</b>', 2); voz.decir('2');
  const botonCancelar = page.getByRole('button', { name: /^Cancelar/ }).filter({ visible: true }).first();
  await d.resaltar(botonCancelar); await dormir(600); await d.quitar();
  await voz.fin();
  await explicar('2x', botonCancelar, {
    titulo: 'Cuándo se puede',
    items: ['Solo ventas en <b>efectivo</b>: las online las cancela el administrador', 'Antes del show y con la <b>anticipación mínima</b>', 'Antes de <b>rendir el neto</b>'],
  }, 'izq');
  await d.tocar(botonCancelar);
  const dialogo = page.locator('div.fixed', { has: page.getByRole('heading', { name: 'Cancelar reserva' }) }).last();
  await dialogo.getByRole('button', { name: 'Sí, cancelar reserva' }).waitFor(); await dormir(700);

  // 3 — Motivo
  await d.texto('Si querés, escribí el <b>motivo</b>: le llega al pasajero', 3); voz.decir('3');
  await d.escribir(dialogo.locator('textarea'), 'Cambio de planes del pasajero');
  await voz.fin();
  await explicar('3x', dialogo.getByText('Esta acción no se puede deshacer', { exact: false }).first(), {
    titulo: 'Al cancelar',
    items: ['Se avisa al <b>pasajero</b> y al <b>administrador</b>', 'Se libera el <b>lugar</b>', 'No se puede <b>deshacer</b>'],
  }, 'abajo');

  // 4 — Confirmar
  await d.texto('Confirmá la <b>cancelación</b>', 4); voz.decir('4');
  const confirmar = dialogo.getByRole('button', { name: 'Sí, cancelar reserva' });
  await d.resaltar(confirmar); await dormir(700); await d.quitar();
  await d.tocar(confirmar);
  await dialogo.waitFor({ state: 'hidden' });
  await voz.fin();

  // 5 — Resultado y plata
  await d.texto('La reserva pasa a <b>Cancelada</b>', 5); voz.decir('5');
  await dormir(1500);
  await voz.fin();
  await explicar('5x', fila, {
    titulo: 'Qué pasa con la plata',
    items: ['Ya cobrada: <b>devolvele el dinero</b> al pasajero', 'Sin cobrar: <b>nada que devolver</b>'],
  }, 'abajo');

  // 6 — Ya rendida: no se puede
  await d.texto('Una venta <b>rendida</b> no se puede cancelar', 6);
  const filaRendida = page.locator('tbody tr', { hasText: 'Sofía Ramos' });
  await d.tocar(filaRendida); await dormir(800);
  const aviso = page.getByText(/ya fue rendida al operador/).filter({ visible: true }).first();
  await aviso.waitFor();
  await d.nota(aviso, { titulo: 'Venta rendida', items: ['Ya no se puede <b>modificar ni cancelar</b>', 'Si necesitás un cambio, pedíselo al <b>administrador</b>'] }, 'abajo');
  voz.decir('6'); await voz.fin(); await d.quitar();

  // 7 — Cierre
  await d.texto(null); await dormir(300);
  await d.cartel({ logo: true, kicker: 'Así de simple', titulo: 'Cancelá con tranquilidad', texto: 'Y avisale siempre al pasajero' });
  voz.decir('7'); await voz.fin(); await dormir(2500);

  await grab.detener();
  const pista = join(SALIDA, '_voz-cancelar', 'pista.wav');
  voz.pista(pista);
  const r = grab.montar(join(SALIDA, boceto ? 'cancelar-boceto.mp4' : 'cancelar-malena.mp4'), pista);
  decir(`Video listo: ${r.cuadros} cuadros, ${r.segundos.toFixed(1)} s`);
} catch (e) {
  await page.screenshot({ path: join(SALIDA, 'error-cancelar.png') }).catch(() => {});
  decir('ERROR: ' + (e as Error).message.split('\n').slice(0, 6).join(' | '));
  await grab.detener().catch(() => {});
}
await cerrar();
