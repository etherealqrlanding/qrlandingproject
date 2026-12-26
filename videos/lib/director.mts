// Director: gestos de "persona" sobre la página (cursor visible, clics, escritura, resaltes y subtítulos)
// encima de la app real. Todo pasa en el navegador; la grabadora lo filma.
import { join } from 'node:path';
import { RAIZ, dormir } from './entorno.mts';

export async function prepararDirector(ctx: any) {
  await ctx.addInitScript({ path: join(RAIZ, 'videos', 'lib', 'overlay.js') });
}

export function director(page: any) {
  const v = (js: string, arg?: unknown) => page.evaluate(`(a)=>window.__v.${js}`.replace('(a)=>', '(a)=>'), arg);
  const llamar = (fn: string, ...args: unknown[]) => page.evaluate(([f, a]: [string, unknown[]]) => { const v = (window as any).__v; if (!v || typeof v[f] !== 'function') throw new Error(`overlay: falta ${f} (${v ? Object.keys(v).join(',') : 'sin __v'}) en ${location.pathname}`); return v[f](...a); }, [fn, args]);

  /** Lleva el elemento al centro de la pantalla con un desplazamiento suave. */
  async function mostrar(loc: any) {
    await loc.waitFor({ state: 'visible' });
    const fuera = await loc.evaluate((e: HTMLElement) => { const r = e.getBoundingClientRect(); return r.top < 90 || r.bottom > innerHeight - 170; });
    if (fuera) { 
      // Solo se mueve el contenedor que se desplaza (en el portal, <main>). scrollIntoView también corría la página
      // entera: el menú salía cortado y quedaba un hueco negro abajo.
      await loc.evaluate((e: HTMLElement) => {
        let caja = e.parentElement;
        while (caja && !(/auto|scroll/.test(getComputedStyle(caja).overflowY) && caja.scrollHeight > caja.clientHeight + 1)) caja = caja.parentElement;
        if (!caja || caja === document.body || caja === document.documentElement) { e.scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }
        const r = e.getBoundingClientRect(), c = caja.getBoundingClientRect();
        caja.scrollBy({ top: r.top + r.height / 2 - (c.top + c.height / 2), behavior: 'smooth' });
      });
      await dormir(900);
    }
  }
  async function centro(loc: any) {
    const b = await loc.boundingBox();
    return { x: b.x + b.width / 2, y: b.y + b.height / 2, b };
  }
  const D = {
    pausa: dormir,
    llamar,
    async cartel(o: object | null) { await llamar('cartel', o); },
    async texto(html: string | null, n?: number) { await llamar('subtitulo', html, n); },
    async mover(loc: any, ms = 550) {
      await mostrar(loc);
      const c = await centro(loc);
      await llamar('cursor', c.x - 6, c.y - 4, ms); await dormir(ms + 40);
      await page.mouse.move(c.x, c.y);
      return c;
    },
    /** Resalta uno o varios elementos; el recuadro los sigue en todo momento. Con `tarjeta`, muestra al lado la información. */
    async resaltar(locs: any | any[], etiqueta?: string, lado: 'arriba' | 'abajo' | 'der' | 'izq' = 'arriba', tarjeta?: { titulo: string; items: string[] }) {
      const lista = Array.isArray(locs) ? locs : [locs];
      await mostrar(lista[0]);
      const els = await Promise.all(lista.map((l: any) => l.elementHandle()));
      await page.evaluate(([e, et, ld, tj]: any) => (window as any).__v.seguir(e, et, ld, tj), [els, etiqueta ?? '', lado, tarjeta ?? null]);
    },
    async quitar() { await llamar('quitarResalte'); },
    async nota(locs: any | any[], tarjeta: { titulo: string; items: string[] }, lado: 'der' | 'izq' | 'abajo' = 'der') {
      await D.resaltar(locs, '', lado, tarjeta);
    },
    async tocar(loc: any, ms = 550) {
      let c = await D.mover(loc, ms);
      const c2 = await centro(loc); // si la pantalla se movió mientras llegaba el cursor, se corrige antes de tocar
      if (Math.abs(c2.x - c.x) > 2 || Math.abs(c2.y - c.y) > 2) { await llamar('cursor', c2.x - 6, c2.y - 4, 150); await dormir(190); await page.mouse.move(c2.x, c2.y); c = c2; }
      await dormir(100);
      await llamar('clic', c.x, c.y);
      await loc.click({ trial: false });
      await dormir(250);
    },
    async escribir(loc: any, texto: string, ms = 450) {
      await D.tocar(loc, ms);
      await loc.pressSequentially(texto, { delay: 20 });
      await dormir(120);
    },
  };
  return D;
}
