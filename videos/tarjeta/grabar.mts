// Video 4 — «Cargá una reserva con tarjeta o PIX» (portal; cuentas con tarjeta habilitada). Ver videos/ESTILO.md.
// Desde api/:  npx tsx ../videos/tarjeta/grabar.mts   (BOCETO=1 para revisar rápido; SIN_BUILD=1 reutiliza la web compilada)
import { join } from 'node:path';
import { crearRecomendador, abrirNavegador, entrarComoRecomendador, SITIO, cerrar, dormir, decir, RAIZ, pool } from '../lib/entorno.mts';
import { prepararDirector, director } from '../lib/director.mts';
import { Grabadora } from '../lib/grabadora.mts';
import { Voz } from '../lib/voz.mts';
import { FRASES, AJUSTES } from './frases.mts';

const SALIDA = join(RAIZ, 'videos', 'salida');
await crearRecomendador('Hotel Demo - Recepción');
// Cuenta que solo cobra online: sin efectivo (no permanente), con tarjeta y PIX.
await pool.query(`UPDATE sellers SET is_permanent = FALSE, card_enabled = TRUE WHERE code = 'VIDEODEMO'`);
const { ctx, page } = await abrirNavegador();
await prepararDirector(ctx);
const d = director(page);
const boceto = !!process.env.BOCETO;
const grab = new Grabadora(page, join(SALIDA, '_cuadros-tarjeta'), boceto ? 960 : 1920, boceto ? 540 : 1080);
const voz = new Voz(join(SALIDA, '_voz-tarjeta'));
await voz.preparar(FRASES, AJUSTES);

async function explicar(id: string, locs: any, tarjeta: { titulo: string; items: string[] }, lado: 'der' | 'izq' | 'abajo' = 'der') {
  await d.nota(locs, tarjeta, lado);
  voz.decir(id); await voz.fin();
  await d.quitar(); await dormir(300);
}
const dialogo = (t: string) => page.locator('div').filter({ has: page.getByText(t) }).last();

try {
  await entrarComoRecomendador(page);
  await page.goto(`${SITIO}/seller`);
  await page.getByText('Tu perfil de recomendador').waitFor(); await dormir(900);
  await d.cartel({ instante: true, logo: true, kicker: 'Portal de recomendadores', titulo: 'Cargá una reserva con tarjeta o PIX', texto: 'Para que el pasajero pague online' });
  await dormir(300);
  await grab.iniciar();
  await dormir(300); voz.marcarInicio(grab.primerCuadro);
  voz.decir('0'); await voz.fin();
  await d.cartel(null); await dormir(400);

  // 1 — Casa y servicio
  await d.texto('En <b>Nueva Reserva</b>, elegí casa y servicio', 1); voz.decir('1');
  const menu = page.getByRole('link', { name: 'Nueva Reserva' });
  await d.tocar(menu);
  await page.waitForFunction(() => [...document.images].every((i) => i.complete && i.naturalWidth > 0), null, { timeout: 20000 }).catch(() => {});
  await d.tocar(page.getByRole('button', { name: /Señor Tango/ }).first());
  await d.tocar(page.getByRole('button', { name: /Reservar esta opción/ }).first());
  await voz.fin();

  // 2 — Datos, fecha y pasajeros
  await d.texto('Completá <b>datos</b>, <b>fecha</b> y <b>pasajeros</b>', 2); voz.decir('2');
  await d.escribir(page.locator('#bf-name'), 'María González', 260);
  await d.escribir(page.locator('#bf-email'), 'maria@ejemplo.com', 260);
  await d.escribir(page.locator('#bf-email-confirm'), 'maria@ejemplo.com', 260);
  await d.escribir(page.locator('input[type=tel]'), '5491133334444', 260);
  await d.tocar(page.locator('#bf-nationality button[aria-haspopup="listbox"], button#bf-nationality').first(), 300); await dormir(250);
  await d.tocar(page.getByRole('option', { name: 'Brasil' }), 300);
  await d.tocar(page.locator('button:not([disabled])').filter({ hasText: /^\d{1,2}$/ }).first(), 400);
  const mas = page.locator('button[aria-label="increment"]').first();
  await d.tocar(mas, 400); await dormir(250);
  const cuenta = mas.locator('xpath=preceding-sibling::span[1]');
  for (let i = 0; i < 3 && Number(await cuenta.innerText()) > 2; i++) await page.locator('button[aria-label="decrement"]').first().evaluate((b: HTMLElement) => b.click());
  await voz.fin();

  // 3 — Forma de pago
  await d.texto('Elegí <b>Tarjeta</b> o <b>PIX</b>', 3); voz.decir('3');
  const tarjeta = page.getByRole('button', { name: /^Tarjeta/ }).first();
  await d.tocar(tarjeta, 500); await voz.fin();
  const bloquePago = page.locator('div').filter({ has: page.getByText(/forma de pago/i) }).filter({ has: tarjeta }).last();
  await explicar('3x', bloquePago, {
    titulo: 'Forma de pago',
    items: ['<b>Tarjeta:</b> se cobra en pesos, al tipo de cambio del día', '<b>PIX:</b> se paga en reales', 'Si tu cuenta solo tiene pago online, el <b>efectivo</b> requiere autorización especial'],
  }, 'izq');

  // 4 — Enviar link
  await d.texto('Tocá <b>Enviar link</b>: le llega al pasajero por email', 4); voz.decir('4');
  const enviar = page.locator('form button[type=submit]');
  await d.resaltar(enviar); await dormir(600);
  await d.tocar(enviar); await d.quitar();
  await dialogo('¡Reserva creada!').waitFor();
  await voz.fin();
  await explicar('4x', dialogo('¡Reserva creada!'), {
    titulo: 'Link de pago',
    items: ['La reserva queda <b>pendiente</b> hasta que el pasajero pague', 'El link vence a las <b>3 horas</b>, igual que el lugar reservado', 'Si no lo recibió, que escriba por <b>WhatsApp</b>'],
  });

  // 5 — Órdenes
  await d.texto('En <b>Órdenes</b>: queda <b>Pendiente</b>', 5); voz.decir('5');
  await d.tocar(page.getByRole('button', { name: 'Ver mis ventas' }));
  const fila = page.locator('tbody tr').first();
  await fila.waitFor(); await dormir(500);
  await d.tocar(fila); await dormir(700);
  await voz.fin();
  const ganancia = page.getByText('Tu ganancia (estimada)', { exact: true }).filter({ visible: true }).first();
  const liquidamos = page.getByText('Te liquidamos', { exact: true }).filter({ visible: true }).first();
  await explicar('5x', [ganancia, ganancia.locator('xpath=following-sibling::*[1]'), liquidamos, liquidamos.locator('xpath=following-sibling::*[1]')], {
    titulo: 'Tu incentivo',
    items: ['<b>Estimado:</b> se confirma cuando el pasajero paga', 'Al pagar, la reserva pasa a <b>Pagada</b>', 'Después te lo <b>liquidamos</b>'],
  }, 'izq');

  // 6 — Cambios y cancelaciones
  await d.texto('Cambios y cancelaciones: los gestiona el <b>administrador</b>', 6); voz.decir('6');
  const aviso = page.getByText(/cualquier cambio o cancelación lo gestiona el administrador/).filter({ visible: true }).first();
  await d.resaltar(aviso); await voz.fin(); await d.quitar();

  // 7 — Cierre
  await d.texto(null); await dormir(300);
  await d.cartel({ logo: true, kicker: 'Así de simple', titulo: 'Cobrá online', texto: 'El pasajero paga y vos seguís todo desde Órdenes' });
  voz.decir('7'); await voz.fin(); await dormir(2500);

  await grab.detener();
  const pista = join(SALIDA, '_voz-tarjeta', 'pista.wav');
  voz.pista(pista);
  const r = grab.montar(join(SALIDA, boceto ? 'tarjeta-boceto.mp4' : 'tarjeta-malena.mp4'), pista);
  decir(`Video listo: ${r.cuadros} cuadros, ${r.segundos.toFixed(1)} s`);
} catch (e) {
  await page.screenshot({ path: join(SALIDA, 'error-tarjeta.png') }).catch(() => {});
  decir('ERROR: ' + (e as Error).message.split('\n').slice(0, 6).join(' | '));
  await grab.detener().catch(() => {});
}
await cerrar();
