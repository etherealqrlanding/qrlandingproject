// Paso 1 del video «¿Qué es Tango QR?»: genera (o reutiliza de la caché) el audio de cada frase con ElevenLabs.
// Desde api/:  npx tsx ../videos/que-es/voz.mts
import { join } from 'node:path';
import { Voz } from '../lib/voz.mts';
import { FRASES, AJUSTES } from './frases.mts';
const voz = new Voz(join(import.meta.dirname, '..', 'salida', '_voz-que-es'));
await voz.preparar(FRASES, AJUSTES);
console.log(`Voz lista: ${Object.keys(FRASES).length} frases`);
