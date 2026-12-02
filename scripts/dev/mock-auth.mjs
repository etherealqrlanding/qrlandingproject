// Simulador mínimo de Supabase Auth (inicio de sesión) para desarrollo LOCAL: `npm run dev:auth`.
// Así la app corre entera en la compu sin claves de Supabase. NO usar en develop ni en producción.
// Los usuarios de prueba quedan en .dev/ (ignorado por git).
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

if (process.env.NODE_ENV === 'production') throw new Error('El simulador de inicio de sesión es solo para local.');

const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const PORT = Number(process.env.MOCK_AUTH_PORT || 54321);
const SECRET = 'local-mock-secret';
const DB_FILE = process.env.MOCK_AUTH_FILE || join(RAIZ, '.dev', 'mock-auth-users.json');
fs.mkdirSync(dirname(DB_FILE), { recursive: true });

// Los recomendadores quedan vinculados a auth.users (migr. 004): en una base local ese registro lo
// crea este simulador. Solo contra localhost.
async function registrarEnLaBase(id) {
  let url = process.env.DATABASE_URL;
  const env = join(RAIZ, 'api', '.env');
  if (!url && fs.existsSync(env)) url = /^[ \t]*DATABASE_URL[ \t]*=[ \t]*["']?([^"'\r\n]+)/m.exec(fs.readFileSync(env, 'utf8'))?.[1];
  if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname)) return;
  try {
    const { default: pg } = await import('pg');
    const c = new pg.Client({ connectionString: url });
    await c.connect();
    try { await c.query('INSERT INTO auth.users (id) VALUES ($1) ON CONFLICT DO NOTHING', [id]); } finally { await c.end(); }
  } catch (e) {
    console.error('No pude registrar el usuario en la base local:', e.message);
  }
}
const users = fs.existsSync(DB_FILE) ? JSON.parse(fs.readFileSync(DB_FILE, 'utf8')) : {};
const save = () => fs.writeFileSync(DB_FILE, JSON.stringify(users, null, 2));

const b64 = (o) => Buffer.from(typeof o === 'string' ? o : JSON.stringify(o)).toString('base64url');
function sign(payload) {
  const h = b64({ alg: 'HS256', typ: 'JWT' });
  const p = b64(payload);
  const s = crypto.createHmac('sha256', SECRET).update(`${h}.${p}`).digest('base64url');
  return `${h}.${p}.${s}`;
}
function verify(token) {
  const [h, p, s] = (token ?? '').split('.');
  if (!s) return null;
  const exp = crypto.createHmac('sha256', SECRET).update(`${h}.${p}`).digest('base64url');
  if (exp !== s) return null;
  const payload = JSON.parse(Buffer.from(p, 'base64url').toString());
  return payload.exp > Date.now() / 1000 ? payload : null;
}
const publicUser = (u) => ({
  id: u.id, aud: 'authenticated', role: 'authenticated', email: u.email,
  email_confirmed_at: u.created_at, phone: '', confirmed_at: u.created_at,
  last_sign_in_at: new Date().toISOString(), app_metadata: { provider: 'email', providers: ['email'] },
  user_metadata: u.user_metadata ?? {}, identities: [], created_at: u.created_at, updated_at: u.created_at,
});
function session(u) {
  const now = Math.floor(Date.now() / 1000);
  const exp = now + 3600;
  const access_token = sign({ sub: u.id, email: u.email, role: 'authenticated', aud: 'authenticated', iat: now, exp });
  const refresh_token = sign({ sub: u.id, typ: 'refresh', iat: now, exp: now + 60 * 86400 });
  return { access_token, token_type: 'bearer', expires_in: 3600, expires_at: exp, refresh_token, user: publicUser(u) };
}
const linkCodes = new Map(); // código del link -> { userId, type, exp }
const byEmail = (e) => Object.values(users).find((u) => u.email === String(e).toLowerCase());
const err = (res, code, msg) => send(res, code, { code, error_code: 'error', msg, message: msg });
function send(res, code, body) {
  res.writeHead(code, {
    'content-type': 'application/json',
    'access-control-allow-origin': '*',
    'access-control-allow-headers': '*',
    'access-control-allow-methods': '*',
  });
  res.end(JSON.stringify(body));
}

http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') return send(res, 204, {});
  const url = new URL(req.url, `http://localhost:${PORT}`);
  let body = {};
  const chunks = [];
  for await (const c of req) chunks.push(c);
  try { body = JSON.parse(Buffer.concat(chunks).toString() || '{}'); } catch { /* vacío */ }
  const bearer = (req.headers.authorization ?? '').replace(/^Bearer /, '');
  const route = `${req.method} ${url.pathname}`;
  console.log(route);

  if (route === 'POST /auth/v1/token') {
    const grant = url.searchParams.get('grant_type');
    if (grant === 'password') {
      const u = byEmail(body.email);
      if (!u || u.password !== body.password) return err(res, 400, 'Invalid login credentials');
      return send(res, 200, session(u));
    }
    if (grant === 'refresh_token') {
      const p = verify(body.refresh_token);
      const u = p && users[p.sub];
      if (!u) return err(res, 400, 'Invalid Refresh Token');
      return send(res, 200, session(u));
    }
  }
  if (route === 'GET /auth/v1/user') {
    const p = verify(bearer);
    const u = p && users[p.sub];
    if (!u) return err(res, 401, 'invalid JWT');
    return send(res, 200, publicUser(u));
  }
  if (route === 'PUT /auth/v1/user') {
    const p = verify(bearer);
    const u = p && users[p.sub];
    if (!u) return err(res, 401, 'invalid JWT');
    if (body.password) u.password = body.password;
    if (body.email) u.email = body.email.toLowerCase();
    if (body.data) u.user_metadata = { ...u.user_metadata, ...body.data };
    save();
    return send(res, 200, publicUser(u));
  }
  if (route === 'POST /auth/v1/logout') return send(res, 204, {});
  // Links de invitación / recuperación (los pide la API con generateLink y los canjea la web con verifyOtp).
  // Como en Supabase: cada código sirve UNA vez y vence a la hora.
  if (route === 'POST /auth/v1/admin/generate_link') {
    const type = body.type;
    let u = byEmail(body.email);
    if (type === 'invite' && !u) {
      u = { id: crypto.randomUUID(), email: String(body.email).toLowerCase(), password: crypto.randomUUID(), user_metadata: body.data ?? {}, created_at: new Date().toISOString() };
      users[u.id] = u; save();
      await registrarEnLaBase(u.id);
    }
    if (!u) return err(res, 404, 'User with this email not found');
    const hashed_token = crypto.randomBytes(24).toString('hex');
    linkCodes.set(hashed_token, { userId: u.id, type, exp: Date.now() + 3600_000 });
    return send(res, 200, {
      ...publicUser(u),
      action_link: `http://localhost:${PORT}/auth/v1/verify?token=${hashed_token}&type=${type}&redirect_to=${encodeURIComponent(body.redirect_to ?? '')}`,
      email_otp: '000000', hashed_token, redirect_to: body.redirect_to ?? '', verification_type: type,
    });
  }
  if (route === 'POST /auth/v1/verify') {
    const c = linkCodes.get(body.token_hash);
    if (!c || c.exp < Date.now() || c.type !== body.type) return err(res, 403, 'Email link is invalid or has expired');
    linkCodes.delete(body.token_hash);
    const u = users[c.userId];
    return u ? send(res, 200, session(u)) : err(res, 403, 'Email link is invalid or has expired');
  }
  if (route === 'POST /auth/v1/admin/users') {
    if (byEmail(body.email)) return err(res, 422, 'User already registered');
    const u = {
      id: crypto.randomUUID(), email: String(body.email).toLowerCase(), password: body.password,
      user_metadata: body.user_metadata ?? {}, created_at: new Date().toISOString(),
    };
    users[u.id] = u; save();
    await registrarEnLaBase(u.id);
    return send(res, 200, publicUser(u));
  }
  if (route === 'GET /auth/v1/admin/users') {
    return send(res, 200, { users: Object.values(users).map(publicUser), aud: 'authenticated' });
  }
  const m = url.pathname.match(/^\/auth\/v1\/admin\/users\/([^/]+)$/);
  if (m) {
    const u = users[m[1]];
    if (!u) return err(res, 404, 'User not found');
    if (req.method === 'GET') return send(res, 200, publicUser(u));
    if (req.method === 'DELETE') { delete users[u.id]; save(); return send(res, 200, {}); }
    if (req.method === 'PUT') {
      if (body.password) u.password = body.password;
      if (body.email) u.email = body.email.toLowerCase();
      if (body.user_metadata) u.user_metadata = { ...u.user_metadata, ...body.user_metadata };
      save();
      return send(res, 200, publicUser(u));
    }
  }
  return err(res, 404, `mock: ruta no implementada ${route}`);
}).listen(PORT, '127.0.0.1', () => console.log(`inicio de sesión local (simulado) en http://localhost:${PORT}`));
