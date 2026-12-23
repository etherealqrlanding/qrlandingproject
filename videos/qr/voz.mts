// Paso 1 del video 2: genera (o reutiliza de la caché) el audio de cada frase con ElevenLabs.
// Desde api/:  npx tsx ../videos/qr/voz.mts
import { join } from 'node:path';
import { Voz } from '../lib/voz.mts';
import { FRASES, AJUSTES } from './frases.mts';
const voz = new Voz(join(import.meta.dirname, '..', 'salida', '_voz-qr'));
await voz.preparar(FRASES, AJUSTES);
console.log(`Voz lista: ${Object.keys(FRASES).length} frases`);
