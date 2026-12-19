// Lleva la vista hasta un elemento y lo deja EXACTAMENTE bajo el menú fijo, en cualquier pantalla.
//
// Por qué no alcanza con `scrollIntoView({ behavior: 'smooth' })`: el navegador calcula el destino UNA vez,
// al empezar. Pero justo después la página se mueve: la tarjeta que estaba elegida se achica, la nueva se
// despliega, cargan fotos y se acomodan las fuentes. El destino calculado queda viejo y la tarjeta termina
// unos píxeles más abajo (o más arriba) de donde debía, sobre todo en el celular, donde cada píxel se nota.
//
// Acá la animación es nuestra: en cada cuadro se vuelve a medir dónde está el elemento y se apunta ahí.
// Cuando llega, se sigue "trabado" en el destino mientras la página siga cambiando de tamaño (hasta unos
// segundos como máximo), y se suelta apenas la persona toca, arrastra o usa la rueda.

const ANIMACION_MS = 420;
// Después de llegar, se sigue corrigiendo mientras haya cambios de tamaño, y como mínimo este tiempo.
const TRABA_MINIMA_MS = 700;
// Sin cambios de tamaño por este tiempo, se da por asentada la página.
const QUIETO_MS = 350;
// Tope absoluto: nunca se pelea con la persona ni consume batería indefinidamente.
const TOPE_MS = 4000;
const MARGEN_POR_DEFECTO_PX = 80;

let cancelarActual: (() => void) | null = null;

function scroller(): HTMLElement {
  return (document.scrollingElement ?? document.documentElement) as HTMLElement;
}

/** Cuánto tiene que quedar libre arriba del elemento (el menú fijo): lo que dice su `scroll-margin-top`. */
function margenSuperior(el: Element): number {
  const px = parseFloat(getComputedStyle(el).scrollMarginTop);
  return Number.isFinite(px) ? px : MARGEN_POR_DEFECTO_PX;
}

/** Posición de scroll a la que el elemento queda bajo el menú, medida AHORA. El navegador la acota solo al
 *  fondo de la página, así que un elemento que no puede llegar arriba (el último) queda lo más arriba posible. */
export function destinoDeScroll(el: Element): number {
  const raiz = scroller();
  const arriba = el.getBoundingClientRect().top + raiz.scrollTop - margenSuperior(el);
  const maximo = Math.max(0, raiz.scrollHeight - window.innerHeight);
  return Math.min(Math.max(0, Math.round(arriba)), maximo);
}

const easeOutCubic = (x: number) => 1 - Math.pow(1 - x, 3);

export function scrollToTarget(el: Element | null | undefined, opciones: { animar?: boolean } = {}): void {
  if (!el || typeof window === 'undefined') return;
  cancelarActual?.();

  const raiz = scroller();
  const reducir = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const animar = (opciones.animar ?? true) && !reducir;
  const inicio = raiz.scrollTop;
  const t0 = performance.now();
  let ultimoCambio = t0;
  let ultimoAlto = raiz.scrollHeight;
  let raf = 0;
  let terminado = false;

  const soltar = () => {
    if (terminado) return;
    terminado = true;
    cancelAnimationFrame(raf);
    ro?.disconnect();
    for (const ev of EVENTOS_DE_USUARIO) window.removeEventListener(ev, soltar);
    if (cancelarActual === soltar) cancelarActual = null;
  };
  cancelarActual = soltar;

  // Si la persona toca, arrastra, usa la rueda o el teclado, la vista pasa a ser suya.
  const EVENTOS_DE_USUARIO = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const;
  for (const ev of EVENTOS_DE_USUARIO) window.addEventListener(ev, soltar, { passive: true, once: true });

  // Cualquier cambio de alto de la página (fotos que cargan, tarjetas que se achican) extiende la traba.
  const ro = typeof ResizeObserver !== 'undefined'
    ? new ResizeObserver(() => { ultimoCambio = performance.now(); })
    : null;
  ro?.observe(document.body);

  const cuadro = (ahora: number) => {
    if (terminado) return;
    const transcurrido = ahora - t0;
    // Cambios de alto que el observador no ve (la altura de scroll cambia sin que cambie el body).
    if (raiz.scrollHeight !== ultimoAlto) { ultimoAlto = raiz.scrollHeight; ultimoCambio = ahora; }

    const destino = destinoDeScroll(el);
    const progreso = animar ? Math.min(1, transcurrido / ANIMACION_MS) : 1;
    const y = progreso >= 1 ? destino : inicio + (destino - inicio) * easeOutCubic(progreso);
    // 'instant' a propósito: la página tiene `scroll-behavior: smooth` y suavizaría cada cuadro, peleándose con esta animación.
    window.scrollTo({ top: y, left: 0, behavior: 'instant' as ScrollBehavior });

    const asentado = progreso >= 1
      && transcurrido >= ANIMACION_MS + TRABA_MINIMA_MS
      && ahora - ultimoCambio >= QUIETO_MS;
    if (asentado || transcurrido >= TOPE_MS) { soltar(); return; }
    raf = requestAnimationFrame(cuadro);
  };
  raf = requestAnimationFrame(cuadro);
}
