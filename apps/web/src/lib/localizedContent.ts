// Textos editables del panel (Nosotros, Términos, Preguntas frecuentes): se escriben a mano en español, inglés y
// portugués. Si falta el del idioma elegido, se muestra el español (nunca una página vacía).
export function pickText(lang: string, t: { es?: string | null; en?: string | null; pt?: string | null }): string {
  const elegido = lang === 'en' ? t.en : lang === 'pt' ? t.pt : t.es;
  return elegido && elegido.trim() ? elegido : (t.es ?? '');
}
