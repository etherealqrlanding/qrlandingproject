// El cliente Supabase tiene detectSessionInUrl: false (para no interferir entre el
// portal de admin y el de vendedores, que comparten cliente). Cuando llegamos vía link
// de invite/recovery, hay que establecer la sesión manualmente parseando el hash.
export interface AuthHashTokens { accessToken: string; refreshToken: string; type: string }

export function parseAuthHashTokens(): AuthHashTokens | null {
  const hash = globalThis.location.hash.slice(1);
  const params = new URLSearchParams(hash);
  const accessToken = params.get('access_token');
  const refreshToken = params.get('refresh_token');
  const type = params.get('type') ?? '';
  if (accessToken && refreshToken && (type === 'invite' || type === 'recovery')) {
    return { accessToken, refreshToken, type };
  }
  return null;
}

// Cuando el link de invitación/recuperación ya se usó o venció, Supabase vuelve a nuestra pantalla con el error en el
// hash (`#error=access_denied&error_code=otp_expired&error_description=...`) y SIN tokens. Si no lo leemos, la persona
// cae en el login sin ninguna explicación.
export interface AuthHashError { code: string; expired: boolean }

export function parseAuthHashError(hash: string = globalThis.location.hash): AuthHashError | null {
  const params = new URLSearchParams(hash.replace(/^#/, ''));
  const error = params.get('error');
  const code = params.get('error_code');
  if (!error && !code) return null;
  const descripcion = (params.get('error_description') ?? '').toLowerCase();
  const expired = code === 'otp_expired' || code === 'flow_state_expired' || /expired|invalid/.test(descripcion);
  return { code: code ?? error ?? 'unknown', expired };
}

// Link nuevo de los mails: `/admin/login?token_hash=...&type=recovery|invite`. No se consume al abrirlo: la pantalla
// muestra un botón "Continuar" y recién ahí se canjea (verifyOtp). Así los servicios de correo que abren los links para
// revisarlos no los gastan antes que la persona.
export interface AuthQueryToken { tokenHash: string; type: 'invite' | 'recovery' }

export function parseAuthQueryToken(search: string = globalThis.location.search): AuthQueryToken | null {
  const params = new URLSearchParams(search);
  const tokenHash = params.get('token_hash');
  const type = params.get('type');
  if (tokenHash && (type === 'invite' || type === 'recovery')) return { tokenHash, type };
  return null;
}

/** Saca los tokens, el código o el error de la barra de direcciones: no deben quedar en el historial ni al recargar. */
export function clearAuthHash(): void {
  const hayCodigo = new URLSearchParams(globalThis.location.search).has('token_hash');
  if (!globalThis.location.hash && !hayCodigo) return;
  globalThis.history.replaceState(null, '', globalThis.location.pathname);
}
