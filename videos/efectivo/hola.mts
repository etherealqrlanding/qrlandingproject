// Genera 3 tomas del saludo inicial (misma frase, distinta semilla) para elegir cuál suena más cálida.
// Desde api/:  npx tsx ../videos/efectivo/hola.mts   → ~/Desktop/voces-argentinas/hola-1.mp3 … hola-3.mp3
import { writeFileSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { clavesEleven, cuerpoEleven } from '../lib/voz.mts';
import { FRASES, AJUSTES } from './frases.mts';
const e = clavesEleven(); if (!e) throw new Error('faltan las claves de ElevenLabs');
const dir = join(homedir(), 'Desktop', 'voces-argentinas'); mkdirSync(dir, { recursive: true });
for (const seed of [1, 2, 3]) {
  const r = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${e.voz}?output_format=mp3_44100_128`, {
    method: 'POST', headers: { 'xi-api-key': e.clave, 'content-type': 'application/json' },
    body: JSON.stringify(cuerpoEleven(FRASES['0'], { ...AJUSTES['0'], seed })),
  });
  if (!r.ok) throw new Error(`ElevenLabs ${r.status}`);
  writeFileSync(join(dir, `hola-${seed}.mp3`), Buffer.from(await r.arrayBuffer()));
  console.log(`hola-${seed}.mp3 listo`);
}
