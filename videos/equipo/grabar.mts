// Video 5 — «Sumá a tu equipo y usá el PIN» (portal; cuentas con «Mi equipo» habilitado). Ver videos/ESTILO.md.
// Desde api/:  npx tsx ../videos/equipo/grabar.mts   (BOCETO=1 para revisar rápido; SIN_BUILD=1 reutiliza la web compilada)
import { join } from 'node:path';
import { crearRecomendador, abrirNavegador, entrarComoRecomendador, SITIO, cerrar, dormir, decir, RAIZ, pool } from '../lib/entorno.mts';
import { hashPin } from '../../api/src/services/pin.ts';
import { prepararDirector, director } from '../lib/director.mts';
import { Grabadora } from '../lib/grabadora.mts';
import { Voz } from '../lib/voz.mts';
import { FRASES, AJUSTES } from './frases.mts';

const SALIDA = join(RAIZ, 'videos', 'salida');
await crearRecomendador('Hotel Demo - Recepción');
// Cuenta con «Mi equipo» habilitado y PIN de administrador (1234, de ejemplo) ya configurado.
await pool.query(`UPDATE sellers SET team_enabled = TRUE, admin_pin_hash = $1, admin_pin_email = 'admin@hotel-demo.example.com' WHERE code = 'VIDEODEMO'`, [hashPin('1234')]);
const { ctx, page } = await abrirNavegador();
await prepararDirector(ctx);
const d = director(page);
const boceto = !!process.env.BOCETO;
const grab = new Grabadora(page, join(SALIDA, '_cuadros-equipo'), boceto ? 960 : 1920, boceto ? 540 : 1080);
const voz = new Voz(join(SALIDA, '_voz-equipo'));
await voz.preparar(FRASES, AJUSTES);

async function explicar(id: string, locs: any, tarjeta: { titulo: string; items: string[] }, lado: 'der' | 'izq' | 'abajo' = 'der') {
  await d.nota(locs, tarjeta, lado);
  voz.decir(id); await voz.fin();
  await d.quitar(); await dormir(300);
}

try {
  await entrarComoRecomendador(page);
  await page.goto(`${SITIO}/seller`);
  await page.getByText('Tu perfil de recomendador').waitFor(); await dormir(900);
  await d.cartel({ instante: true, logo: true, kicker: 'Portal de recomendadores', titulo: 'Sumá a tu equipo y usá el PIN', texto: 'Para saber quién cerró cada venta' });
  await dormir(300);
  await grab.iniciar();
  await dormir(300); voz.marcarInicio(grab.primerCuadro);
  voz.decir('0'); await voz.fin();
  await d.cartel(null); await dormir(400);

  // 1 — Mi Equipo
  await d.texto('En <b>Mi Equipo</b> cargás a quienes venden con tu código', 1); voz.decir('1');
  const menu = page.getByRole('link', { name: 'Mi Equipo' });
  await d.resaltar(menu); await dormir(300);
  await d.tocar(menu); await d.quitar();
  await page.getByText('Administrador de la cuenta').waitFor(); await dormir(300);
  await voz.fin();
  await explicar('1x', page.getByText(/^Si trabajás con más gente bajo tu mismo código/).first(), {
    titulo: 'Tu equipo',
    items: ['No tienen usuario: firman cada venta con su <b>PIN</b>', 'Es para tu control: <b>no cambia tu incentivo</b>; cobrás vos', 'Un reclamo de venta online lo aprobás con tu <b>PIN de administrador</b>'],
  }, 'abajo');

  // 2 — Administrador
  await d.texto('El <b>administrador</b> de la cuenta', 2); voz.decir('2');
  const admin = page.getByText('Administrador de la cuenta').locator('xpath=ancestor::div[3]');
  await d.resaltar(admin); await voz.fin();
  await explicar('2x', admin, {
    titulo: 'PIN de administrador',
    items: ['Se pide para <b>sumar, desactivar o eliminar</b> gente', 'Te lo damos nosotros', 'Lo cambiás con <b>Editar</b>'],
  }, 'abajo');

  // 3 — Agregar persona
  await d.texto('Tocá <b>Agregar persona</b> y cargá sus datos', 3); voz.decir('3');
  await d.tocar(page.getByRole('button', { name: /Agregar persona/ }), 500); await dormir(400);
  const nombre = page.getByPlaceholder('Nombre'), pin = page.getByPlaceholder(/Su PIN/), tel = page.getByPlaceholder(/Teléfono/), email = page.getByPlaceholder(/^Email/);
  await d.escribir(nombre, 'Valentina Ríos', 260);
  await d.escribir(pin, '4821', 260);
  await d.escribir(tel, '+54 9 11 5555-4444', 260);
  await voz.fin();
  await explicar('3x', [nombre, pin, tel, email], {
    titulo: 'Datos de la persona',
    items: ['<b>PIN:</b> de 4 a 6 dígitos', '<b>Teléfono:</b> con código de país y WhatsApp', '<b>Email</b> (opcional): para que resetee su PIN sola'],
  }, 'abajo');

  // 4 — PIN de administrador y guardar
  await d.texto('Ingresá tu <b>PIN de administrador</b> y guardá', 4); voz.decir('4');
  await d.escribir(page.getByPlaceholder('PIN de administrador'), '1234', 260);
  await d.tocar(page.getByRole('button', { name: 'Guardar', exact: true }).last(), 450);
  await page.getByText('Valentina Ríos').first().waitFor();
  await voz.fin();
  await d.texto('¡Listo! Ya puede <b>cargar ventas</b>', 4); voz.decir('4b'); await voz.fin();

  // 5 — Su fila
  await d.texto('En su fila: <b>ventas</b>, editar, desactivar o eliminar', 5); voz.decir('5');
  const fila = page.getByText('Valentina Ríos').first().locator('xpath=ancestor::div[3]');
  await d.resaltar(fila); await voz.fin();
  await explicar('5x', fila, {
    titulo: 'Acciones',
    items: ['<b>Desactivar y eliminar</b> piden tu PIN de administrador', 'Cada persona cambia <b>su propio PIN</b> ingresándolo'],
  }, 'abajo');

  // 6 — Quién cerró la venta
  await d.texto('Al cargar una reserva, indicá <b>quién la cerró</b>', 6); voz.decir('6');
  await d.tocar(page.getByRole('link', { name: 'Nueva Reserva' }), 500);
  await page.waitForFunction(() => [...document.images].every((i) => i.complete && i.naturalWidth > 0), null, { timeout: 20000 }).catch(() => {});
  await d.tocar(page.getByRole('button', { name: /Señor Tango/ }).first(), 450);
  await d.tocar(page.getByRole('button', { name: /Reservar esta opción/ }).first(), 450);
  const selector = page.getByText('— Sin especificar —');
  await selector.waitFor();
  await d.tocar(selector, 450); await dormir(300);
  await d.tocar(page.getByRole('option', { name: /Valentina/ }), 350);
  const pinVenta = page.getByPlaceholder('Su PIN');
  await pinVenta.waitFor();
  await voz.fin();
  await explicar('6x', [page.getByText('¿Quién de tu equipo cerró esta venta?').locator('xpath=ancestor::div[1]')], {
    titulo: 'Quién cerró la venta',
    items: ['Es <b>opcional</b>: en blanco, la venta es «de la casa»', 'Si elegís a alguien, le pide su <b>PIN</b>', 'No es una contraseña: solo <b>confirma</b> que fue esa persona'],
  }, 'abajo');

  // 7 — Cierre
  await d.texto(null); await dormir(300);
  await d.cartel({ logo: true, kicker: 'Así de simple', titulo: 'Tu equipo, bajo control', texto: 'Cada venta firmada con su PIN' });
  voz.decir('7'); await voz.fin(); await dormir(2500);

  await grab.detener();
  const pista = join(SALIDA, '_voz-equipo', 'pista.wav');
  voz.pista(pista);
  const r = grab.montar(join(SALIDA, boceto ? 'equipo-boceto.mp4' : 'equipo-malena.mp4'), pista);
  decir(`Video listo: ${r.cuadros} cuadros, ${r.segundos.toFixed(1)} s`);
} catch (e) {
  await page.screenshot({ path: join(SALIDA, 'error-equipo.png') }).catch(() => {});
  decir('ERROR: ' + (e as Error).message.split('\n').slice(0, 6).join(' | '));
  await grab.detener().catch(() => {});
}
await cerrar();
