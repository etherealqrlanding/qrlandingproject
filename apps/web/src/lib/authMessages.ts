// Supabase devuelve sus errores de autenticación en inglés. Acá se traducen a mensajes claros para quien usa el
// panel o el portal, sin revelar de más (credenciales inválidas no distingue "no existe" de "contraseña mal").
export function friendlyAuthError(message: string | undefined | null): string {
  const m = (message ?? '').toLowerCase();
  if (!m) return 'No pudimos completar la operación. Probá de nuevo.';
  if (m.includes('invalid login credentials')) return 'Email o contraseña incorrectos.';
  if (m.includes('email not confirmed')) return 'Tu email todavía no está confirmado. Pedí un link nuevo desde "¿Olvidaste tu contraseña?".';
  if (m.includes('rate limit') || m.includes('too many') || m.includes('over_request_rate')) return 'Hiciste demasiados intentos. Esperá unos minutos y probá de nuevo.';
  if (m.includes('same password') || m.includes('different from the old')) return 'La contraseña nueva tiene que ser distinta de la anterior.';
  if (m.includes('password should be at least') || m.includes('weak') || m.includes('password is known')) return 'La contraseña es demasiado débil o muy común. Elegí otra más larga y difícil de adivinar.';
  if (m.includes('session') && (m.includes('missing') || m.includes('expired') || m.includes('not found'))) return 'El link ya no es válido o venció. Pedí uno nuevo.';
  if (m.includes('jwt') || m.includes('token') && (m.includes('expired') || m.includes('invalid'))) return 'El link ya no es válido o venció. Pedí uno nuevo.';
  if (m.includes('failed to fetch') || m.includes('network') || m.includes('load failed')) return 'No pudimos conectar. Revisá tu conexión y probá de nuevo.';
  if (m.includes('user not found')) return 'Email o contraseña incorrectos.';
  if (m.includes('banned') || m.includes('disabled')) return 'Tu acceso no está habilitado actualmente. Contactá al administrador.';
  // Mensajes que ya vienen en español (los de nuestra propia API o validaciones) se dejan tal cual.
  return /[áéíóúñ¿¡]|\b(tu|contraseña|acceso|conexión)\b/i.test(message ?? '') ? (message as string) : 'No pudimos completar la operación. Probá de nuevo.';
}
