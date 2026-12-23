// Paso 1 del video cancelar: genera (o reutiliza de la caché) el audio. Desde api/:  npx tsx ../videos/cancelar/voz.mts
import { join } from 'node:path';
import { Voz } from '../lib/voz.mts';
import { FRASES, AJUSTES } from './frases.mts';
const voz = new Voz(join(import.meta.dirname, '..', 'salida', '_voz-cancelar'));
await voz.preparar(FRASES, AJUSTES);
console.log(`Voz lista: ${Object.keys(FRASES).length} frases`);
