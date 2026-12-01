// Qué parte de una respuesta de error le llega a la pantalla. Si el servidor manda un `code`
// (REFUND_REQUIRED, SETTLED_CONFIRM_REQUIRED) va el cuerpo entero para poder reaccionar; si no,
// solo `details` (errores de validación). Antes el código se perdía y el panel nunca ofrecía confirmar.
export function errorDetails(body: unknown): unknown {
  const b = body as { code?: unknown; details?: unknown } | null | undefined;
  return b?.code ? b : b?.details;
}
