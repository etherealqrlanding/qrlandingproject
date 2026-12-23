// Grabadora: captura la pantalla del navegador cuadro a cuadro (JPEG de alta calidad) con sus tiempos
// reales y arma el MP4 con ffmpeg. Más nítido que el video integrado de Playwright.
import { mkdirSync, rmSync, writeFileSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { dormir, ffmpeg } from './entorno.mts';

export class Grabadora {
  private cuadros: { archivo: string; t: number }[] = [];
  private cdp: any;
  private n = 0;
  constructor(private page: any, private dir: string, private ancho = 1920, private alto = 1080) {}

  async iniciar() {
    rmSync(this.dir, { recursive: true, force: true }); mkdirSync(this.dir, { recursive: true });
    this.cdp = await this.page.context().newCDPSession(this.page);
    this.cdp.on('Page.screencastFrame', (f: any) => {
      const archivo = join(this.dir, `f${String(this.n++).padStart(6, '0')}.jpg`);
      writeFileSync(archivo, Buffer.from(f.data, 'base64'));
      this.cuadros.push({ archivo, t: f.metadata.timestamp });
      this.cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
    });
    await this.cdp.send('Page.startScreencast', { format: 'jpeg', quality: process.env.BOCETO ? 65 : 92, maxWidth: this.ancho, maxHeight: this.alto, everyNthFrame: 1 });
  }
  /** Segundo (reloj de pared) del primer cuadro: sirve para alinear el audio. */
  get primerCuadro() { return this.cuadros[0]?.t ?? 0; }
  private fin = 0;
  async detener() { this.fin = Date.now() / 1000; await this.cdp.send('Page.stopScreencast').catch(() => {}); await dormir(400); }

  /** El último cuadro dura hasta que se pidió detener: una pantalla quieta no emite cuadros nuevos y, si no, el cierre se comería la cola. */
  private duracionUltimo(t: number) { return Math.max(0.5, this.fin - t); }

  /** Arma el MP4 a 30 cuadros por segundo respetando cuánto duró cada imagen. */
  montar(salida: string, audio?: string) {
    const c = this.cuadros; if (c.length < 2) throw new Error('no se grabó nada');
    const lista = c.map((f, i) => `file '${f.archivo.replace(/\\/g, '/')}'\nduration ${Math.max(0.001, (i < c.length - 1 ? c[i + 1].t - f.t : this.duracionUltimo(f.t))).toFixed(4)}`).join('\n') + `\nfile '${c[c.length - 1].archivo.replace(/\\/g, '/')}'\n`;
    const txt = join(this.dir, 'lista.txt'); writeFileSync(txt, lista);
    // BOCETO=1: baja calidad y resolución para revisar ritmo, textos y voz en segundos. Sin esa variable, calidad final.
    const calidad = process.env.BOCETO
      ? ['-vf', 'fps=15,scale=960:540,format=yuv420p', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '30']
      : ['-vf', `fps=30,scale=${this.ancho}:${this.alto}:flags=lanczos,format=yuv420p`, '-c:v', 'libx264', '-preset', 'slow', '-crf', '17'];
    const args = ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', txt, ...(audio ? ['-i', audio] : []),
      ...calidad, '-movflags', '+faststart',
      ...(audio ? ['-c:a', 'aac', '-b:a', '192k'] : []), salida];
    execFileSync(ffmpeg, args, { stdio: 'inherit' });
    return { cuadros: c.length, segundos: c[c.length - 1].t - c[0].t };
  }
}
