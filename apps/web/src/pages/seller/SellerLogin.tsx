import { useState, useEffect } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useSellerAuth } from '../../hooks/useSellerAuth';
import { supabase } from '../../lib/supabase';
import { sellerApi } from '../../lib/sellerApi';
import { parseAuthHashTokens, parseAuthHashError, parseAuthQueryToken, clearAuthHash } from '../../lib/authHashTokens';
import { friendlyAuthError } from '../../lib/authMessages';
import Spinner, { LoadingScreen } from '../../components/Spinner';
import Logo from '../../components/Logo';
import IconInput from '../../components/form/IconInput';
import { Eye, EyeOff, Lock, Mail } from 'lucide-react';

const EyeIcon = () => <Eye className="h-[18px] w-[18px]" strokeWidth={1.7} aria-hidden />;
const EyeOffIcon = () => <EyeOff className="h-[18px] w-[18px]" strokeWidth={1.7} aria-hidden />;

export default function SellerLogin() {
  const { signIn, session, me, loading, meLoading, hasTransientError } = useSellerAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const from = (location.state as { from?: { pathname: string } } | null)?.from?.pathname ?? '/seller';

  const [hashTokens] = useState(parseAuthHashTokens);
  // Link vencido o ya usado: Supabase vuelve con el error en la URL. Se explica y se ofrece pedir uno nuevo.
  const [hashError] = useState(parseAuthHashError);
  // Link de los mails (`?token_hash=`): no se consume al abrirlo, sino al apretar "Continuar" (ver handleConfirmLink).
  const [queryToken] = useState(parseAuthQueryToken);
  const [mode, setMode] = useState<'login' | 'confirm-link' | 'set-password' | 'forgot-password'>(hashTokens ? 'set-password' : queryToken ? 'confirm-link' : hashError ? 'forgot-password' : 'login');
  const [sessionEstablishing, setSessionEstablishing] = useState(Boolean(hashTokens));

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [passwordConfirm, setPasswordConfirm] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showPasswordConfirm, setShowPasswordConfirm] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(hashError ? 'El link venció o ya se usó (cada link sirve una sola vez y dura 1 hora). Ingresá tu email y te mandamos uno nuevo.' : null);
  const [success, setSuccess] = useState<string | null>(null);

  // Cuando hay tokens en el hash, establecemos la sesión manualmente
  // (el cliente tiene detectSessionInUrl: false).
  useEffect(() => {
    // Los tokens (o el error) no deben quedar en la barra de direcciones ni en el historial.
    // El código del link nuevo se queda en la URL hasta que se canjea, por si la persona recarga antes de continuar.
    if (!queryToken) clearAuthHash();
    if (!hashTokens) return;
    supabase.auth
      .setSession({ access_token: hashTokens.accessToken, refresh_token: hashTokens.refreshToken })
      .then(({ error: err }) => {
        if (err) {
          setError('El link ya no es válido o venció. Ingresá tu email y te mandamos uno nuevo.');
          setMode('forgot-password');
        }
      })
      .finally(() => setSessionEstablishing(false));
  // Solo al montar
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Redirect al portal solo en modo login
  useEffect(() => {
    if (mode !== 'login') return;
    if (session && me) navigate(from, { replace: true });
  }, [session, me, navigate, from, mode]);

  // Sesión válida pero API rechazó con 403 → cuenta inactiva o no vinculada. Cubre el caso
  // de llegar a esta pantalla con una sesión vieja ya inválida; se ignora mientras hay un
  // submit en curso, porque ese caso ya lo maneja el catch de handleLogin directamente, sin
  // la carrera de este efecto reaccionando a medio camino.
  useEffect(() => {
    if (mode !== 'login' || submitting) return;
    if (session && !me && !loading && !meLoading && !hasTransientError) {
      setError('Tu acceso no está habilitado actualmente. Si alguna vez tuviste una cuenta activa, contactá al administrador.');
    }
  }, [session, me, loading, meLoading, hasTransientError, mode, submitting]);

  // ── Olvidé mi contraseña ─────────────────────────────────
  const handleForgotPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await sellerApi.forgotPassword(email.trim().toLowerCase());
      setSuccess('Si tu email está registrado, recibirás un link para restablecer tu contraseña en los próximos minutos.');
    } catch {
      // Respuesta genérica para no revelar si el email existe
      setSuccess('Si tu email está registrado, recibirás un link para restablecer tu contraseña en los próximos minutos.');
    } finally {
      setSubmitting(false);
    }
  };

  if (loading || sessionEstablishing) {
    return <LoadingScreen label="Verificando acceso..." />;
  }

  if (mode === 'login' && session && me) return <Navigate to={from} replace />;

  // ── Crear / resetear contraseña ──────────────────────────
  const handleSetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!session) {
      setError('El link ya no es válido o venció. Pedí uno nuevo.');
      setMode('forgot-password');
      return;
    }
    if (password !== passwordConfirm) {
      setError('Las contraseñas no coinciden.');
      return;
    }
    if (password.length < 8) {
      setError('La contraseña debe tener al menos 8 caracteres.');
      return;
    }

    setSubmitting(true);
    try {
      const { error: err } = await supabase.auth.updateUser({ password });
      if (err) throw err;
      // Con la contraseña nueva, se cierran las sesiones que hubiera abiertas en otros dispositivos.
      supabase.auth.signOut({ scope: 'others' }).catch(() => { /* no bloquea el ingreso */ });
      setSuccess('¡Contraseña creada! Ingresando al portal...');
      setTimeout(() => navigate('/seller', { replace: true }), 1500);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  // ── Login normal ─────────────────────────────────────────
  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return; // refuerzo además de disabled={submitting} en el botón
    setError(null);
    setSubmitting(true);
    try {
      await signIn(email.trim().toLowerCase(), password);
    } catch (err) {
      setError(friendlyAuthError((err as Error).message));
    } finally {
      setSubmitting(false);
    }
  };

  // ── Continuar desde el link del mail: recién acá se consume el código ──
  const handleConfirmLink = async () => {
    if (!queryToken || submitting) return;
    setError(null);
    setSubmitting(true);
    try {
      const { error: err } = await supabase.auth.verifyOtp({ token_hash: queryToken.tokenHash, type: queryToken.type });
      if (err) throw err;
      clearAuthHash();
      setMode('set-password');
    } catch {
      clearAuthHash();
      setError('El link venció o ya se usó (cada link sirve una sola vez y dura 1 hora). Ingresá tu email y te mandamos uno nuevo.');
      setMode('forgot-password');
    } finally {
      setSubmitting(false);
    }
  };

  const isInvite = (hashTokens?.type ?? queryToken?.type) === 'invite';
  const submitLabel = isInvite ? 'Crear contraseña e ingresar' : 'Guardar contraseña';

  return (
    <div className="h-[100dvh] overflow-y-auto flex flex-col items-center bg-ink px-4">
      <div className="w-full max-w-md my-auto py-4 sm:py-6">
        <div className="flex justify-center mb-2 sm:mb-3">
          <Logo className="h-16 sm:h-20 w-auto" />
        </div>
        <p className="text-center text-[11px] sm:text-xs font-medium uppercase tracking-[0.25em] sm:tracking-[0.3em] text-gold-soft mb-3 sm:mb-6">
          Portal de recomendadores
        </p>

        {/* ── Link del mail: botón Continuar (los antivirus de correo no lo pueden gastar) ── */}
        {mode === 'confirm-link' && (
          <div className="rounded-2xl border border-gold/15 bg-ink-soft/60 p-4 sm:p-6 space-y-3 sm:space-y-4 ring-1 ring-inset ring-gold/10">
            <div>
              <h1 className="font-display text-xl sm:text-2xl text-cream">
                {isInvite ? 'Te damos la bienvenida' : 'Restablecer contraseña'}
              </h1>
              <p className="mt-1 text-sm text-cream/50">
                {isInvite
                  ? 'Tocá Continuar para crear tu contraseña y entrar al portal.'
                  : 'Tocá Continuar para elegir una nueva contraseña.'}
              </p>
            </div>
            <button type="button" onClick={handleConfirmLink} disabled={submitting} className="btn-primary w-full disabled:opacity-50">
              {submitting ? <><Spinner size="sm" className="mr-2" />Verificando...</> : 'Continuar'}
            </button>
            <button
              type="button"
              onClick={() => { clearAuthHash(); setError(null); setMode('login'); }}
              className="block w-full text-center text-xs text-cream/40 hover:text-cream/70 transition-colors"
            >
              ← Volver al inicio de sesión
            </button>
          </div>
        )}

        {/* ── Crear / resetear contraseña ── */}
        {mode === 'set-password' && (
          <form onSubmit={handleSetPassword} className="rounded-2xl border border-gold/15 bg-ink-soft/60 p-4 sm:p-6 space-y-3 sm:space-y-4 ring-1 ring-inset ring-gold/10">
            <div>
              <h1 className="font-display text-xl sm:text-2xl text-cream">
                {isInvite ? 'Crear tu contraseña' : 'Nueva contraseña'}
              </h1>
              <p className="mt-1 text-sm text-cream/50">
                {isInvite
                  ? 'Bienvenido a Tango QR. Elegí una contraseña para acceder al portal cuando quieras.'
                  : 'Ingresá y confirmá tu nueva contraseña.'}
              </p>
            </div>

            <label className="block">
              <span className="block text-[13px] sm:text-sm font-medium text-cream/80 mb-1">Contraseña</span>
              <div className="relative">
                <IconInput icon={Lock} type={showPassword ? 'text' : 'password'}
                  required autoFocus autoComplete="new-password"
                  value={password} onChange={(e) => setPassword(e.target.value)}
                  className="input pr-10"
                  placeholder="Mínimo 8 caracteres"
                />
                <button
                  type="button"
                  tabIndex={-1}
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                  className="absolute inset-y-0 right-0 flex items-center px-3 text-cream/40 hover:text-cream/70 transition-colors"
                >
                  {showPassword ? <EyeOffIcon /> : <EyeIcon />}
                </button>
              </div>
            </label>

            <label className="block">
              <span className="block text-[13px] sm:text-sm font-medium text-cream/80 mb-1">Confirmar contraseña</span>
              <div className="relative">
                <IconInput icon={Lock} type={showPasswordConfirm ? 'text' : 'password'}
                  required autoComplete="new-password"
                  value={passwordConfirm} onChange={(e) => setPasswordConfirm(e.target.value)}
                  className="input pr-10" />
                <button
                  type="button"
                  tabIndex={-1}
                  onClick={() => setShowPasswordConfirm((v) => !v)}
                  aria-label={showPasswordConfirm ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                  className="absolute inset-y-0 right-0 flex items-center px-3 text-cream/40 hover:text-cream/70 transition-colors"
                >
                  {showPasswordConfirm ? <EyeOffIcon /> : <EyeIcon />}
                </button>
              </div>
            </label>

            {error && (
              <div role="alert" className="rounded-md border border-bordeaux-light/40 bg-bordeaux-deep/20 p-3 text-sm text-cream/90">
                {error}
              </div>
            )}
            {success && (
              <div className="rounded-md border border-emerald-800/40 bg-emerald-900/20 p-3 text-sm text-emerald-400">
                {success}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting || Boolean(success)}
              className="btn-primary w-full disabled:opacity-50"
            >
              {submitting ? <><Spinner size="sm" className="mr-2" />Guardando...</> : submitLabel}
            </button>
            <button
              type="button"
              onClick={() => { setError(null); setSuccess(null); setMode('forgot-password'); }}
              className="block w-full text-center text-xs text-cream/40 hover:text-cream/70 transition-colors"
            >
              ¿El link no funciona? Pedir uno nuevo
            </button>
          </form>
        )}

        {/* ── Login normal ── */}
        {mode === 'login' && (
          <form onSubmit={handleLogin} className="rounded-2xl border border-gold/15 bg-ink-soft/60 p-4 sm:p-6 space-y-3 sm:space-y-4 ring-1 ring-inset ring-gold/10">
            <h1 className="font-display text-xl sm:text-2xl text-cream">Iniciar sesión</h1>

            <label className="block">
              <span className="block text-[13px] sm:text-sm font-medium text-cream/80 mb-1">Email</span>
              <IconInput icon={Mail} type="email" required autoFocus autoComplete="email"
                value={email} onChange={(e) => setEmail(e.target.value)}
                />
            </label>

            <label className="block">
              <span className="block text-[13px] sm:text-sm font-medium text-cream/80 mb-1">Contraseña</span>
              <div className="relative">
                <IconInput icon={Lock} type={showPassword ? 'text' : 'password'}
                  required minLength={6} autoComplete="current-password"
                  value={password} onChange={(e) => setPassword(e.target.value)}
                  className="pr-10" />
                <button
                  type="button"
                  tabIndex={-1}
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                  className="absolute inset-y-0 right-0 flex items-center px-3 text-cream/40 hover:text-cream/70 transition-colors"
                >
                  {showPassword ? <EyeOffIcon /> : <EyeIcon />}
                </button>
              </div>
            </label>

            {error && (
              <div role="alert" className="rounded-md border border-bordeaux-light/40 bg-bordeaux-deep/20 p-3 text-sm text-cream/90">
                {error}
              </div>
            )}

            <button type="submit" disabled={submitting} className="btn-primary w-full disabled:opacity-50">
              {submitting ? <><Spinner size="sm" className="mr-2" />Ingresando...</> : 'Ingresar'}
            </button>

            <button
              type="button"
              onClick={() => { setError(null); setSuccess(null); setMode('forgot-password'); }}
              className="tap block w-full text-center text-xs text-cream/40 hover:text-cream/70 transition-colors"
            >
              ¿Olvidaste tu contraseña?
            </button>
          </form>
        )}

        {/* ── Olvidé mi contraseña ── */}
        {mode === 'forgot-password' && (
          <form onSubmit={handleForgotPassword} className="rounded-2xl border border-gold/15 bg-ink-soft/60 p-4 sm:p-6 space-y-3 sm:space-y-4 ring-1 ring-inset ring-gold/10">
            <div>
              <h1 className="font-display text-xl sm:text-2xl text-cream">Restablecer contraseña</h1>
              <p className="mt-1 text-sm text-cream/50">
                Ingresá tu email y te enviamos un link para crear una nueva contraseña.
              </p>
            </div>

            {error && !success && (
              <div role="alert" className="rounded-md border border-bordeaux-light/40 bg-bordeaux-deep/20 p-3 text-sm text-cream/90">
                {error}
              </div>
            )}

            {!success && (
              <label className="block">
                <span className="block text-[13px] sm:text-sm font-medium text-cream/80 mb-1">Email</span>
                <IconInput icon={Mail} type="email" required autoFocus autoComplete="email"
                  value={email} onChange={(e) => setEmail(e.target.value)}
                  />
              </label>
            )}

            {success && (
              <div className="rounded-md border border-emerald-800/40 bg-emerald-900/20 p-3 text-sm text-emerald-400">
                {success}
              </div>
            )}

            {!success && (
              <button type="submit" disabled={submitting} className="btn-primary w-full disabled:opacity-50">
                {submitting ? <><Spinner size="sm" className="mr-2" />Enviando...</> : 'Enviar link de acceso'}
              </button>
            )}

            <button
              type="button"
              onClick={() => { setError(null); setSuccess(null); setEmail(''); setMode('login'); }}
              className="block w-full text-center text-xs text-cream/40 hover:text-cream/70 transition-colors"
            >
              ← Volver al inicio de sesión
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
