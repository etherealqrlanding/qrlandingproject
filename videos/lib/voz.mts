// Narración: genera la voz de cada frase (voz del sistema, sin servicios externos), mide cuánto dura
// y arma la pista de audio con cada frase en el segundo exacto en que empieza su paso.
import { execFileSync, spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { mkdirSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
// Independiente del entorno de grabación (que bloquea internet): las voces se piden en un paso aparte.
const ffmpeg: string = createRequire(resolve(import.meta.dirname, '..', 'package.json'))('ffmpeg-static');
const dormir = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Duración en segundos de un audio, medida con ffmpeg (funciona igual en Mac y Windows; `afinfo` es solo de Mac). */
function duracion(archivo: string) {
  const salida = spawnSync(ffmpeg, ['-i', archivo], { encoding: 'utf8' }).stderr;
  const m = /Duration: (\d+):(\d+):([\d.]+)/.exec(salida);
  if (!m) throw new Error('no se pudo medir la duración de ' + archivo);
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
}

export type Ajuste = { stability?: number; style?: number; seed?: number };
/** Ajustes de voz por defecto de Malena (ver videos/ESTILO.md). `ajuste` permite darle más expresión a una frase puntual. */
export function cuerpoEleven(texto: string, ajuste: Ajuste = {}) {
  return {
    text: texto, model_id: 'eleven_multilingual_v2',
    voice_settings: { stability: ajuste.stability ?? 0.55, similarity_boost: 0.8, style: ajuste.style ?? 0.15, use_speaker_boost: true, speed: 1.08 },
    ...(ajuste.seed != null ? { seed: ajuste.seed } : {}),
  };
}
export function clavesEleven() {
  const f = join(homedir(), '.tangoqr-elevenlabs.env');
  if (!existsSync(f)) return null;
  const v: Record<string, string> = {};
  for (const l of readFileSync(f, 'utf8').split('\n')) { const m = /^([A-Z_]+)=(.*)$/.exec(l.trim()); if (m) v[m[1]] = m[2]; }
  return v.ELEVENLABS_API_KEY && v.ELEVENLABS_VOICE_ID ? { clave: v.ELEVENLABS_API_KEY, voz: v.ELEVENLABS_VOICE_ID } : null;
}

export class Voz {
  private dur = new Map<string, number>();
  private inicios: { id: string; seg: number }[] = [];
  private t0 = 0; // segundo (reloj de pared) del primer cuadro grabado
  private termina = 0;
  private registro: string[] = [];
  private marca(t: string) { this.registro.push(`${(Date.now() / 1000 - this.t0).toFixed(1)}s ${t}`); }
  constructor(private dir: string, private voz = process.env.VOZ ?? 'Diego', private ritmo = 172) { mkdirSync(dir, { recursive: true }); }

  /** Sintetiza todas las frases por adelantado (así se sabe cuánto dura cada una). Con ElevenLabs si hay clave; si no, la voz del sistema. */
  async preparar(frases: Record<string, string>, ajustes: Record<string, Ajuste> = {}) {
    const eleven = clavesEleven();
    for (const [id, texto] of Object.entries(frases)) {
      const wav = join(this.dir, `${id}.wav`);
      if (eleven && !process.env.VOZ_SISTEMA) {
        // Caché por texto: una frase que no cambió no se vuelve a pedir (cada pedido consume caracteres del plan).
        const mp3 = join(this.dir, `cache-${createHash('sha1').update(eleven.voz + '|v1.08|' + JSON.stringify(ajustes[id] ?? {}) + '|' + texto).digest('hex').slice(0, 16)}.mp3`);
        if (!existsSync(mp3)) {
          const r = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${eleven.voz}?output_format=mp3_44100_128`, {
            method: 'POST', headers: { 'xi-api-key': eleven.clave, 'content-type': 'application/json' },
            body: JSON.stringify(cuerpoEleven(texto, ajustes[id])),
          });
          if (!r.ok) throw new Error(`ElevenLabs ${r.status}: ${(await r.text()).slice(0, 200)}`);
          writeFileSync(mp3, Buffer.from(await r.arrayBuffer()));
        }
        execFileSync(ffmpeg, ['-y', '-loglevel', 'error', '-i', mp3, '-ar', '44100', '-ac', '1', wav]);
      } else {
        if (process.platform !== 'darwin') throw new Error('Sin clave de ElevenLabs (~/.tangoqr-elevenlabs.env) y la voz del sistema solo existe en Mac.');
        const aiff = join(this.dir, `${id}.aiff`);
        execFileSync('say', ['-v', this.voz, '-r', String(this.ritmo), '-o', aiff, texto]);
        execFileSync(ffmpeg, ['-y', '-loglevel', 'error', '-i', aiff, '-ar', '44100', '-ac', '1', wav]);
      }
      this.dur.set(id, duracion(wav));
    }
  }
  marcarInicio(t0: number) { this.t0 = t0; }
  /** Empieza a "decir" la frase ahora. */
  decir(id: string) {
    const ahora = Date.now() / 1000;
    this.inicios.push({ id, seg: ahora - this.t0 });
    this.marca(`dice ${id} (${this.dur.get(id)!.toFixed(1)}s)`);
    this.termina = ahora + this.dur.get(id)! + 0.25;
  }
  /** Espera a que termine la frase en curso: el paso nunca se corta antes de que la voz acabe. */
  async fin() { const resto = this.termina - Date.now() / 1000; this.marca(resto > 0 ? `  espera voz ${resto.toFixed(1)}s` : `  la voz esperó ${(-resto).toFixed(1)}s`); if (resto > 0) await dormir(resto * 1000); }

  pista(salida: string) {
    writeFileSync(join(this.dir, 'tiempos.txt'), this.registro.join('\n'));
    const entradas = this.inicios.flatMap((i) => ['-i', join(this.dir, `${i.id}.wav`)]);
    const filtros = this.inicios.map((i, k) => `[${k}:a]adelay=${Math.round(Math.max(0, i.seg) * 1000)}:all=1[a${k}]`);
    const mezcla = `${this.inicios.map((_, k) => `[a${k}]`).join('')}amix=inputs=${this.inicios.length}:normalize=0,loudnorm=I=-16:TP=-1.5[out]`;
    execFileSync(ffmpeg, ['-y', '-loglevel', 'error', ...entradas, '-filter_complex', [...filtros, mezcla].join(';'), '-map', '[out]', '-ar', '44100', salida]);
  }
}
