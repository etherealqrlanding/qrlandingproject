// Video 1 — "Cómo cargar una reserva en efectivo y confirmar el cobro" (portal del recomendador).
// Voz de ElevenLabs (Malena) + subtítulos por paso + tarjetas de información junto a cada elemento.
// Desde api/:  npx tsx ../videos/efectivo/grabar.mts      (SIN_BUILD=1 reutiliza la web ya compilada)
import { join } from 'node:path';
import { crearRecomendador, abrirNavegador, entrarComoRecomendador, SITIO, cerrar, dormir, decir, RAIZ } from '../lib/entorno.mts';
import { prepararDirector, director } from '../lib/director.mts';
import { Grabadora } from '../lib/grabadora.mts';
import { Voz } from '../lib/voz.mts';
import { FRASES, AJUSTES } from './frases.mts';

const SALIDA = join(RAIZ, 'videos', 'salida');
await crearRecomendador('Hotel Demo - Recepción');
const { ctx, page } = await abrirNavegador();
await prepararDirector(ctx);
const d = director(page);
const grab = new Grabadora(page, join(SALIDA, '_cuadros-efectivo'), process.env.BOCETO ? 960 : 1920, process.env.BOCETO ? 540 : 1080);
const voz = new Voz(join(SALIDA, '_voz-efectivo'));
await voz.preparar(FRASES, AJUSTES); // usa el audio ya generado (npx tsx ../videos/efectivo/voz.mts)

/** Resalta, muestra la tarjeta y deja que la voz explique; después la retira. */
async function explicar(id: string, locs: any, tarjeta: { titulo: string; items: string[] }, lado: 'der' | 'izq' | 'abajo' = 'der') {
  await d.nota(locs, tarjeta, lado);
  voz.decir(id); await voz.fin();
  await d.quitar(); await dormir(300);
}
const dialogo = (t: string) => page.locator('div').filter({ has: page.getByText(t) }).last();

try {
  // Fuera de cámara: entrar al portal y dejar la web cargada.
  await entrarComoRecomendador(page);
  await page.goto(`${SITIO}/seller`);
  await page.waitForLoadState('networkidle'); await dormir(1200);
  await d.cartel({ instante: true, logo: true, kicker: 'Portal de recomendadores', titulo: 'Cargá una reserva en efectivo', texto: 'Y confirmá el cobro, paso a paso' });
  await dormir(300);
  await grab.iniciar();
  await dormir(300); voz.marcarInicio(grab.primerCuadro);
  voz.decir('0'); await voz.fin();
  await d.cartel(null); await dormir(400);

  // 1 — Nueva Reserva
  await d.texto('Entrá a <b>Nueva Reserva</b>', 1); voz.decir('1');
  const menu = page.getByRole('link', { name: 'Nueva Reserva' });
  await d.resaltar(menu); await dormir(700);
  await d.tocar(menu); await d.quitar();
  await page.waitForFunction(() => [...document.images].every((i) => i.complete && i.naturalWidth > 0), null, { timeout: 20000 }).catch(() => {});
  await voz.fin();

  // 2 — La casa
  await d.texto('Elegí la <b>casa</b> a la que va tu pasajero', 2); voz.decir('2');
  const casa = page.getByRole('button', { name: /Señor Tango/ }).first();
  await d.resaltar(casa); await dormir(700);
  await d.tocar(casa); await d.quitar(); await voz.fin();

  // 3 — El servicio
  await d.texto('Elegí el <b>servicio</b> y tocá «Reservar esta opción»', 3); voz.decir('3');
  const reservar = page.getByRole('button', { name: /Reservar esta opción/ }).first();
  await d.resaltar(reservar); await dormir(600);
  await d.tocar(reservar); await d.quitar(); await voz.fin();

  // 4 — Datos del pasajero
  await d.texto('Completá los <b>datos del pasajero</b>', 4); voz.decir('4');
  const nombre = page.locator('#bf-name'), mail = page.locator('#bf-email'), mail2 = page.locator('#bf-email-confirm');
  const tel = page.locator('input[type=tel]');
  const nac = page.locator('#bf-nationality button[aria-haspopup="listbox"], button#bf-nationality').first();
  await d.escribir(nombre, 'María González', 260);
  await d.escribir(mail, 'maria@ejemplo.com', 260);
  await d.escribir(mail2, 'maria@ejemplo.com', 260);
  await d.escribir(tel, '5491133334444', 260);
  await d.tocar(nac, 300); await dormir(250);
  await d.tocar(page.getByRole('option', { name: 'Brasil' }), 300);
  await voz.fin();
  await explicar('4x', [nombre, mail, mail2, tel, nac], {
    titulo: 'Datos del pasajero',
    items: ['Los campos con <b>asterisco (*)</b> son obligatorios', 'El email se escribe <b>dos veces</b> y no se puede pegar: evita errores de tipeo', 'El teléfono es <b>opcional</b>'],
  });

  // 5 — Fecha
  await d.texto('Elegí la <b>fecha</b> del show', 5); voz.decir('5');
  const dia = page.locator('button:not([disabled])').filter({ hasText: /^\d{1,2}$/ }).first();
  await d.resaltar(dia); await dormir(600);
  await d.tocar(dia); await d.quitar(); await voz.fin();
  const calendario = page.locator('div').filter({ has: page.getByText('Pocos lugares') }).filter({ has: page.getByText('Lu', { exact: true }) }).last();
  await explicar('5x', calendario, {
    titulo: 'El calendario',
    items: ['Solo aparecen las fechas <b>disponibles</b>', '<b>Amarillo:</b> quedan pocos lugares', '<b>Rojo:</b> sin cupo', 'Para reservas del mismo día hay un <b>horario límite</b>'],
  });

  // 6 — Pasajeros
  await d.texto('Indicá cuántos <b>pasajeros</b> son', 6); voz.decir('6');
  const mas = page.locator('button[aria-label="increment"]').first();
  await d.tocar(mas); await dormir(250);
  // Garantía: el ejemplo siempre muestra 2 adultos (si algún clic de más se coló, se corrige antes de explicar).
  const cuenta = mas.locator('xpath=preceding-sibling::span[1]');
  for (let i = 0; i < 3 && Number(await cuenta.innerText()) > 2; i++) await page.locator('button[aria-label="decrement"]').first().evaluate((b: HTMLElement) => b.click());
  await voz.fin();
  const pax = page.locator('div').filter({ has: page.getByText('Adultos') }).filter({ has: page.getByText('Infantes', { exact: true }) }).last();
  await explicar('6x', pax, {
    titulo: 'Pasajeros',
    items: ['Al menos <b>1 adulto</b>', 'Menores e infantes, según la edad de cada servicio', 'Los infantes <b>no pagan entrada</b> ni ocupan lugar', 'Con <b>traslado</b>, el hotel de retiro es obligatorio'],
  }, 'izq');

  // 7 — Forma de pago
  await d.texto('Elegí <b>Pago al recomendador</b>: el pasajero te paga en efectivo', 7); voz.decir('7');
  const pago = page.getByRole('button', { name: /Pago al recomendador/ }).first();
  await d.tocar(pago); await voz.fin();
  const bloquePago = page.locator('div').filter({ has: page.getByText(/forma de pago/i) }).filter({ has: pago }).last();
  await explicar('7x', bloquePago, {
    titulo: 'Forma de pago',
    items: ['<b>Pago al recomendador:</b> efectivo. La reserva queda <b>pendiente</b> hasta que confirmes el cobro', '<b>Tarjeta y PIX</b> aparecen solo si tu cuenta los tiene habilitados'],
  }, 'izq');

  // 8 — Confirmar
  await d.texto('Revisá y tocá <b>Confirmar reserva</b>', 8); voz.decir('8');
  const confirmar = page.locator('form button[type=submit]');
  await d.resaltar(confirmar); await dormir(700);
  await d.tocar(confirmar); await d.quitar(); await dialogo('¡Reserva ingresada!').waitFor(); await voz.fin();

  // 9 — Reserva ingresada
  await d.texto('La reserva queda <b>registrada</b>', 9); voz.decir('9');
  await voz.fin();
  await explicar('9x', dialogo('¡Reserva ingresada!'), {
    titulo: 'Email al pasajero',
    items: ['Le llega un email: <b>«falta el pago»</b>, con los pasos a seguir', 'No muestra importes: el monto lo definís <b>vos</b>'],
  });
  const ventas = page.getByRole('button', { name: 'Ver mis ventas' });
  await d.tocar(ventas); await page.locator('tbody tr').first().waitFor();

  // 10 — Pendiente
  await d.texto('Queda <b>Pendiente</b>: tenés <b>12 horas</b> para cobrarla', 10); voz.decir('10');
  const fila = page.locator('tbody tr').first();
  await voz.fin();
  await explicar('10x', fila.getByText('Pendiente'), {
    titulo: 'Plazo de 12 horas',
    items: ['A las <b>3 horas</b> de vencer te llega un aviso (portal y celular)', 'Si no la cobrás, <b>caduca</b> y se libera el lugar'],
  }, 'abajo');

  // 11 — Confirmar cobro
  await d.texto('Cuando el pasajero te pague, tocá <b>Confirmar cobro</b>', 11); voz.decir('11');
  await d.tocar(fila);
  const cobro = page.getByRole('button', { name: /Confirmar cobro en efectivo/ }).first();
  await d.resaltar(cobro); await dormir(500); await d.quitar();
  await voz.fin();
  const netoEtiqueta = page.getByText('Neto a rendir', { exact: true }).filter({ visible: true }).first();
  await explicar('11x', [netoEtiqueta, netoEtiqueta.locator('xpath=following-sibling::*[1]')], {
    titulo: 'Neto a rendir',
    items: ['Es lo que le <b>rendís a Tango QR</b>', 'Tu ganancia: lo que cobrás <b>menos el neto</b>'],
  }, 'izq');
  await d.tocar(cobro);

  // 12 — Moneda y confirmación
  await d.texto('Indicá en qué <b>moneda</b> cobraste y confirmá', 12); voz.decir('12');
  await d.resaltar(page.getByRole('button', { name: 'Pesos (ARS)' }), undefined, 'abajo'); await dormir(900); await d.quitar();
  await d.tocar(page.getByRole('button', { name: 'Pesos (ARS)' })); await dormir(300);
  await d.tocar(page.getByRole('button', { name: 'Sí, cobré el dinero' })); await page.getByRole('button', { name: 'Sí, cobré el dinero' }).waitFor({ state: 'hidden' });
  await voz.fin();

  // 13 — Listo
  await d.texto('¡Listo! La reserva pasa a <b>Cobrada</b> y el pasajero recibe su <b>entrada</b>', 13); voz.decir('13');
  await d.nota(fila, { titulo: 'Reserva cobrada', items: ['El pasajero recibe por email su <b>entrada</b> (voucher en PDF)'] }, 'abajo').catch(() => {});
  await voz.fin(); await d.quitar(); await dormir(300);
  await d.texto(null); await dormir(500);
  await d.cartel({ logo: true, kicker: 'Así de simple', titulo: 'Cargá, cobrá y confirmá', texto: 'Cualquier duda, escribinos desde la sección Ayuda' });
  voz.decir('14'); await voz.fin(); await dormir(2500);

  await grab.detener();
  const pista = join(SALIDA, '_voz-efectivo', 'pista.wav');
  voz.pista(pista);
  const r = grab.montar(join(SALIDA, process.env.BOCETO ? 'efectivo-boceto.mp4' : 'efectivo-malena.mp4'), pista);
  decir(`Video listo: ${r.cuadros} cuadros, ${r.segundos.toFixed(1)} s`);
} catch (e) {
  await page.screenshot({ path: join(SALIDA, 'error.png') }).catch(() => {});
  decir('ERROR: ' + (e as Error).message.split('\n').slice(0, 6).join(' | '));
  await grab.detener().catch(() => {});
}
await cerrar();
