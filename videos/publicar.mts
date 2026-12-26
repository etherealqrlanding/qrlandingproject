// Pasa los videos finales (videos/salida, 1080p) a la app: 720p liviano en apps/web/public/guia/.
// Desde api/:  npx tsx ../videos/publicar.mts qr ordenes …   (sin nombres: todos). La portada no se toca: es el cartel de apertura.
import { execFileSync, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const ffmpeg: string = createRequire(join(import.meta.dirname, 'package.json'))('ffmpeg-static');
const ARCHIVO: Record<string, string> = {
  'que-es': 'que-es-tango-qr', ganancias: 'cuanto-ganas', archivo: 'tu-archivo', configuracion: 'configuracion', qr: 'qr-y-alias', efectivo: 'efectivo',
  modificar: 'modificar-reserva', cancelar: 'cancelar-reserva', tarjeta: 'tarjeta', equipo: 'equipo', ordenes: 'ordenes-y-liquidaciones',
};
const pedidos = process.argv.slice(2);
for (const n of pedidos.length ? pedidos : Object.keys(ARCHIVO)) {
  if (!ARCHIVO[n]) throw new Error(`No conozco el video «${n}». Opciones: ${Object.keys(ARCHIVO).join(', ')}`);
  const destino = join(import.meta.dirname, '..', 'apps', 'web', 'public', 'guia', `${ARCHIVO[n]}.mp4`);
  execFileSync(ffmpeg, ['-y', '-loglevel', 'error', '-i', join(import.meta.dirname, 'salida', `${n}-malena.mp4`), '-vf', 'scale=1280:720:flags=lanczos',
    '-c:v', 'libx264', '-preset', 'slow', '-crf', '26', '-c:a', 'aac', '-b:a', '80k', '-ac', '1', '-movflags', '+faststart', destino]);
  const m = /Duration: (\d+):(\d+):([\d.]+)/.exec(spawnSync(ffmpeg, ['-i', destino], { encoding: 'utf8' }).stderr)!;
  const s = Math.round(Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]));
  console.log(`${ARCHIVO[n]}: ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`);
}
