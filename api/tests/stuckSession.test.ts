import { test } from 'node:test';
import assert from 'node:assert/strict';
import { releaseStuckSession, type SessionEvents } from '../src/assistant/stuckSession.ts';

/** Sesión falsa: devuelve en orden los `stop_reason` del último idle y anota lo que se le manda. */
function fakeEvents(stopReasons: Array<string | null>) {
  const sent: string[] = [];
  const events = {
    list: () => (async function* () {
      const reason = stopReasons.length > 1 ? stopReasons.shift() : stopReasons[0];
      if (reason) yield { type: 'session.status_idle', stop_reason: { type: reason } };
    })(),
    send: async (_id: string, body: { events: Array<{ type: string }> }) => {
      sent.push(...body.events.map((e) => e.type));
    },
  } as unknown as SessionEvents;
  return { events, sent };
}

test('🔴 una conversación que quedó esperando una consulta se interrumpe para poder seguir', async () => {
  const { events, sent } = fakeEvents(['requires_action', 'requires_action', 'end_turn']);
  assert.equal(await releaseStuckSession(events, 's1', { waitMs: 0 }), true);
  assert.deepEqual(sent, ['user.interrupt']);
});

test('una conversación sana o nueva no se toca', async () => {
  for (const reason of ['end_turn', 'budget_reached', null]) {
    const { events, sent } = fakeEvents([reason]);
    assert.equal(await releaseStuckSession(events, 's1', { waitMs: 0 }), false);
    assert.deepEqual(sent, []);
  }
});

test('si la plataforma tarda, no queda esperando para siempre', async () => {
  const { events, sent } = fakeEvents(['requires_action']);
  assert.equal(await releaseStuckSession(events, 's1', { attempts: 3, waitMs: 0 }), true);
  assert.deepEqual(sent, ['user.interrupt']);
});
