import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildPortalAuthLink } from '../src/services/authLinkLogic.js';

const login = 'https://tangoqr.net/seller/login';

test('el mail lleva a nuestra pantalla con el código, no al link directo de Supabase', () => {
  const url = buildPortalAuthLink(login, { action_link: 'https://x.supabase.co/auth/v1/verify?token=abc', hashed_token: 'h4sh/+=', verification_type: 'recovery' });
  assert.equal(url, 'https://tangoqr.net/seller/login?token_hash=h4sh%2F%2B%3D&type=recovery');
  assert.ok(!url.includes('supabase.co'));
});

test('la invitación también usa nuestra pantalla', () => {
  assert.match(buildPortalAuthLink(login, { action_link: 'a', hashed_token: 'zz', verification_type: 'invite' }), /type=invite$/);
});

test('sin código de Supabase (o con otro tipo) se cae al link directo', () => {
  assert.equal(buildPortalAuthLink(login, { action_link: 'https://x/verify' }), 'https://x/verify');
  assert.equal(buildPortalAuthLink(login, { action_link: 'https://x/verify', hashed_token: 'h', verification_type: 'magiclink' }), 'https://x/verify');
});
