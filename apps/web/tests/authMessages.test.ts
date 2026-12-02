import { test } from 'node:test';
import assert from 'node:assert/strict';
import { friendlyAuthError } from '../src/lib/authMessages.ts';
import { parseAuthHashError } from '../src/lib/authHashTokens.ts';

test('los errores de Supabase se traducen y no revelan si el email existe', () => {
  assert.equal(friendlyAuthError('Invalid login credentials'), 'Email o contraseña incorrectos.');
  assert.equal(friendlyAuthError('User not found'), 'Email o contraseña incorrectos.');
  assert.match(friendlyAuthError('email rate limit exceeded'), /demasiados intentos/i);
  assert.match(friendlyAuthError('New password should be different from the old password.'), /distinta/);
  assert.match(friendlyAuthError('Password should be at least 6 characters'), /débil/);
  assert.match(friendlyAuthError('Failed to fetch'), /conectar/);
  assert.match(friendlyAuthError('Auth session missing!'), /link/);
});

test('un mensaje ya en español se conserva y uno desconocido en inglés se reemplaza', () => {
  assert.equal(friendlyAuthError('Tu acceso no está habilitado actualmente.'), 'Tu acceso no está habilitado actualmente.');
  assert.match(friendlyAuthError('Something weird happened'), /No pudimos completar/);
  assert.match(friendlyAuthError(undefined), /No pudimos completar/);
});

test('el error de un link vencido en la URL se reconoce', () => {
  const vencido = parseAuthHashError('#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired');
  assert.deepEqual(vencido, { code: 'otp_expired', expired: true });
  assert.equal(parseAuthHashError('#access_token=a&refresh_token=b&type=recovery'), null);
  assert.equal(parseAuthHashError(''), null);
  assert.equal(parseAuthHashError('#error=server_error&error_code=unexpected_failure&error_description=boom')?.expired, false);
});

test('el link nuevo de los mails se lee de la URL solo si trae código y un tipo válido', async () => {
  const { parseAuthQueryToken } = await import('../src/lib/authHashTokens.ts');
  assert.deepEqual(parseAuthQueryToken('?token_hash=abc123&type=recovery'), { tokenHash: 'abc123', type: 'recovery' });
  assert.deepEqual(parseAuthQueryToken('?type=invite&token_hash=zz'), { tokenHash: 'zz', type: 'invite' });
  assert.equal(parseAuthQueryToken('?token_hash=abc123&type=magiclink'), null);
  assert.equal(parseAuthQueryToken('?type=recovery'), null);
  assert.equal(parseAuthQueryToken(''), null);
});
