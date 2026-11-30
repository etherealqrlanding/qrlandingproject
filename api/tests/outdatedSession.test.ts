import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isSessionOutdated, type AgentVersions } from '../src/assistant/outdatedSession.ts';

const api = (session: { id: string; version: number }, current: number): AgentVersions => ({
  sessions: { retrieve: async () => ({ agent: session }) },
  agents: { retrieve: async () => ({ version: current }) },
});

test('una conversación creada con una versión anterior del asistente está vieja', async () => {
  assert.equal(await isSessionOutdated(api({ id: 'agent_a', version: 1 }, 5), 's1', 'agent_a'), true);
});

test('con la versión actual se sigue en la misma conversación', async () => {
  assert.equal(await isSessionOutdated(api({ id: 'agent_a', version: 5 }, 5), 's1', 'agent_a'), false);
});

test('si se cambió de agente, la conversación del anterior está vieja', async () => {
  assert.equal(await isSessionOutdated(api({ id: 'agent_viejo', version: 5 }, 5), 's1', 'agent_a'), true);
});

test('si no se puede consultar, no se corta la conversación', async () => {
  const roto: AgentVersions = {
    sessions: { retrieve: async () => { throw new Error('sin red'); } },
    agents: { retrieve: async () => ({ version: 5 }) },
  };
  assert.equal(await isSessionOutdated(roto, 's1', 'agent_a'), false);
});
