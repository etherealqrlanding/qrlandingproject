// Paso 1 del video modificar: genera (o reutiliza de la caché) el audio. Desde api/:  npx tsx ../videos/modificar/voz.mts
import { join } from 'node:path';
import { Voz } from '../lib/voz.mts';
import { FRASES, AJUSTES } from './frases.mts';
const voz = new Voz(join(import.meta.dirname, '..', 'salida', '_voz-modificar'));
await voz.preparar(FRASES, AJUSTES);
console.log(`Voz lista: ${Object.keys(FRASES).length} frases`);
