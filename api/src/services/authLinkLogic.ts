// Link de acceso (invitación / recuperación de contraseña) que va en los mails.
//
// El link directo de Supabase (`action_link`) se gasta con el primer GET: los servicios de correo y antivirus que
// "abren" los links para revisarlos lo consumen antes que la persona, que llega con un "link ya usado". En su lugar el
// mail lleva a NUESTRA pantalla de ingreso con el código (`token_hash`): ahí hay un botón "Continuar" y recién al
// apretarlo se consume (`verifyOtp`). Un GET automático a nuestra pantalla no gasta nada.
// Si Supabase no devolviera el código, se cae al link directo de siempre.
export interface SupabaseLinkProps {
  action_link: string;
  hashed_token?: string | null;
  verification_type?: string | null;
}

export function buildPortalAuthLink(loginUrl: string, props: SupabaseLinkProps): string {
  const type = props.verification_type;
  if (props.hashed_token && (type === 'recovery' || type === 'invite')) {
    const sep = loginUrl.includes('?') ? '&' : '?';
    return `${loginUrl}${sep}token_hash=${encodeURIComponent(props.hashed_token)}&type=${type}`;
  }
  return props.action_link;
}
