// Crea (la primera vez) o actualiza (las siguientes) el agente del asistente del admin y su entorno
// en Claude Managed Agents. NO se corre en cada pregunta: es un paso de configuración.
//
//   npm --workspace api run asistente:setup
//
// - Sin ASSISTANT_ENVIRONMENT_ID / ASSISTANT_AGENT_ID: los crea e imprime los IDs para cargarlos
//   como variables en Render (develop y prod usan agentes distintos: corrélo con la key de cada uno).
// - Con los IDs: actualiza el agente (nueva versión) con el prompt y las herramientas actuales.
//   Hay que volver a correrlo cuando cambia .claude/contexto/negocio.md o tools.ts.
//
// No toca ninguna base de datos. Solo habla con la API de Anthropic.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import Anthropic from '@anthropic-ai/sdk';
import { config } from '../config.js';
import { assistantTools, findRepoRoot } from '../assistant/tools.js';
import { buildSystemPrompt } from '../assistant/assistantLogic.js';
import { REPO_MOUNT_PATH } from '../assistant/session.js';

if (!config.ANTHROPIC_API_KEY) {
  console.error('Falta ANTHROPIC_API_KEY en el entorno.');
  process.exit(1);
}
const root = findRepoRoot();
if (!root) {
  console.error('No encontré .claude/contexto/negocio.md subiendo desde este script.');
  process.exit(1);
}

const negocio = readFileSync(join(root, '.claude', 'contexto', 'negocio.md'), 'utf8');
const funcional = readFileSync(join(root, '.claude', 'contexto', 'funcional.md'), 'utf8');
const { riesgos } = JSON.parse(readFileSync(join(root, 'scripts', 'solidez', 'riesgos.json'), 'utf8')) as {
  riesgos: Array<{ estado: string; severidad: string; descripcion: string }>;
};
const system = buildSystemPrompt({
  negocio,
  funcional,
  riesgosAbiertos: riesgos.filter((r) => r.estado !== 'cerrado').map((r) => `[${r.severidad}] ${r.descripcion}`),
  // Se le explica el acceso al código solo si la API monta el repo (hay token configurado).
  repoPath: config.ASSISTANT_GITHUB_TOKEN ? REPO_MOUNT_PATH : undefined,
});

const client = new Anthropic({ apiKey: config.ANTHROPIC_API_KEY });

const tools = [
  ...assistantTools.map((t) => ({
    type: 'custom' as const,
    name: t.name,
    description: t.description,
    input_schema: t.input_schema,
  })),
  // Lectura del código del repo montado: SOLO read/glob/grep (lista blanca). bash, write, edit y la
  // web quedan apagados: el agente no puede modificar archivos, correr comandos ni salir a internet.
  ...(config.ASSISTANT_GITHUB_TOKEN ? [{
    type: 'agent_toolset_20260401' as const,
    default_config: { enabled: false },
    configs: (['read', 'glob', 'grep'] as const).map((name) => ({
      name, enabled: true, permission_policy: { type: 'always_allow' as const },
    })),
  }] : []),
];

// Sonnet 5.5 con effort medium: elegido el 28/11/2026 comparando las mismas preguntas contra Opus
// (la mitad de costo, respuestas correctas) y Haiku (muy barato pero contó mal los cupos). Si hace
// falta más profundidad se cambia acá y se vuelve a correr el setup (nueva versión del agente).
// ASSISTANT_LABEL distingue los agentes de develop y prod en la Console (por defecto, NODE_ENV).
const label = process.env.ASSISTANT_LABEL ?? config.NODE_ENV;
const agentConfig = {
  name: `Asistente Tango QR (${label})`,
  description: 'Asistente de solo lectura del panel de administración de Tango QR.',
  model: { id: 'claude-sonnet-5-5', effort: 'medium' as const },
  system,
  tools,
  metadata: { proyecto: 'tangoqr', fase: '1-solo-lectura' },
};

let environmentId = config.ASSISTANT_ENVIRONMENT_ID;
if (!environmentId) {
  // El agente no tiene bash ni archivos (solo herramientas propias que ejecuta nuestra API), así que
  // el contenedor no necesita salida a internet: red limitada sin hosts.
  const env = await client.beta.environments.create({
    name: `tangoqr-asistente-${label}`,
    config: { type: 'cloud', networking: { type: 'limited', allowed_hosts: [] } },
  });
  environmentId = env.id;
  console.log(`✓ Entorno creado: ASSISTANT_ENVIRONMENT_ID=${env.id}`);
}

if (config.ASSISTANT_AGENT_ID) {
  const updated = await client.beta.agents.update(config.ASSISTANT_AGENT_ID, agentConfig);
  console.log(`✓ Agente actualizado: ${updated.id} (versión ${updated.version}), ${tools.length} herramientas, prompt de ${system.length} caracteres.`);
} else {
  const agent = await client.beta.agents.create(agentConfig);
  console.log(`✓ Agente creado: ASSISTANT_AGENT_ID=${agent.id} (versión ${agent.version}), ${tools.length} herramientas.`);
}
console.log('Cargá los IDs nuevos como variables de entorno de la API (Render y api/.env).');
