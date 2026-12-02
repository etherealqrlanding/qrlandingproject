// Prueba en el celular sin deploy: `npm run dev:movil`.
// Abre un túnel (cloudflared o ngrok) a la web local y la sirve con la API y el login simulado detrás del mismo
// servidor (ver vite.config.ts). Antes tienen que estar corriendo `npm run dev:api` y `npm run dev:auth`.
// Solo para local: usa el login simulado y la base de Docker/local, nunca develop ni prod.
import { spawn } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const PUERTO_WEB = 5173;
const hijos = [];
const salir = (code = 0) => { for (const h of hijos) { try { h.kill(); } catch { /* ya terminó */ } } process.exit(code); };
process.on('SIGINT', () => salir());
process.on('SIGTERM', () => salir());

async function responde(url) { try { return (await fetch(url)).status > 0; } catch { return false; } }
if (!(await responde('http://localhost:4000/health'))) { console.error('Falta la API: corré `npm run dev:api` en otra terminal.'); process.exit(1); }
if (!(await responde(`http://localhost:${process.env.MOCK_AUTH_PORT || 54321}/`))) { console.error('Falta el login simulado: corré `npm run dev:auth`.'); process.exit(1); }

// cloudflared (túnel rápido, sin cuenta ni aviso previo) es lo preferido; ngrok queda de alternativa.
// Con USAR_NGROK=1 se fuerza ngrok (necesita agente >= 3.30: `ngrok update`).
let url = null;
const conCloudflared = process.env.USAR_NGROK !== '1';
if (conCloudflared) {
  const cf = spawn('cloudflared', ['tunnel', '--no-autoupdate', '--url', `http://localhost:${PUERTO_WEB}`], { stdio: ['ignore', 'pipe', 'pipe'] });
  hijos.push(cf);
  cf.on('exit', () => { console.error('cloudflared se cerró.'); salir(1); });
  const leer = (d) => { url ??= String(d).match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/)?.[0] ?? null; };
  cf.stdout.on('data', leer); cf.stderr.on('data', leer);
  for (let i = 0; i < 40 && !url; i++) await new Promise((r) => setTimeout(r, 500));
} else {
  const ngrok = spawn('ngrok', ['http', String(PUERTO_WEB), '--log=false'], { stdio: 'ignore' });
  hijos.push(ngrok);
  ngrok.on('exit', () => { console.error('ngrok se cerró (¿agente viejo, otro túnel abierto o falta el authtoken?).'); salir(1); });
  for (let i = 0; i < 30 && !url; i++) {
    await new Promise((r) => setTimeout(r, 1000));
    try {
      const t = await (await fetch('http://127.0.0.1:4040/api/tunnels')).json();
      url = t.tunnels?.find((x) => x.public_url?.startsWith('https://'))?.public_url ?? null;
    } catch { /* todavía arrancando */ }
  }
}
if (!url) { console.error('No pude obtener la dirección del túnel.'); salir(1); }

// Con la dirección pública conocida se arranca Vite: el front llama a /api y /auth/v1 del mismo origen.
const vite = spawn('npm', ['--workspace', 'apps/web', 'run', 'dev'], {
  cwd: RAIZ, stdio: 'inherit',
  env: { ...process.env, VITE_DEV_PROXY: '1', VITE_API_URL: '', VITE_SUPABASE_URL: url },
});
hijos.push(vite);
vite.on('exit', (c) => salir(c ?? 0));
console.log(`\n📱 Abrí esto en el celular (y también en la compu): ${url}\n   Si el túnel tarda unos segundos en responder, recargá.\n   Ctrl+C para cerrar todo.\n`);
