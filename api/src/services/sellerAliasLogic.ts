// Alias de recomendador: dos palabras en minúsculas separadas por un punto (`foco.toro`). Es lo que el recomendador le
// dice al cliente ("entrá a tangoqr.net/foco.toro"): más fácil de recordar y de dictar que un código tipo HOT-123.
//
// Regla pura (sin base ni config), con tests. La MISMA lista de palabras está copiada en la migración 077 (que
// genera los alias de los recomendadores existentes y de los nuevos): un test exige que coincidan.
//
// El código viejo (`sellers.code`) sigue siendo válido siempre: hay QR impresos y cookies de 30 días con él.
export const ALIAS_WORDS: readonly string[] = [
  // animales
  'toro', 'zorro', 'gato', 'perro', 'lobo', 'oso', 'tigre', 'leon', 'puma', 'jaguar', 'condor', 'halcon', 'aguila',
  'gorrion', 'cisne', 'pato', 'ciervo', 'caballo', 'yegua', 'potro', 'vaca', 'oveja', 'cabra', 'conejo', 'ardilla',
  'delfin', 'ballena', 'foca', 'tortuga', 'mono', 'tucan', 'loro', 'colibri', 'mariposa', 'abeja', 'hormiga', 'grillo',
  // naturaleza
  'sol', 'luna', 'mar', 'rio', 'cielo', 'nube', 'viento', 'fuego', 'tierra', 'monte', 'valle', 'campo', 'selva', 'isla',
  'playa', 'arena', 'roca', 'piedra', 'lago', 'bosque', 'nieve', 'lluvia', 'rocio', 'brisa', 'trueno', 'rayo', 'estrella',
  'cometa', 'aurora', 'alba', 'ocaso', 'bahia', 'cerro', 'sierra', 'pampa', 'llano', 'laguna', 'cascada', 'arroyo',
  // plantas y frutas
  'flor', 'rosa', 'lirio', 'jazmin', 'laurel', 'cedro', 'pino', 'roble', 'olivo', 'mango', 'limon', 'naranja', 'durazno',
  'cereza', 'manzana', 'pera', 'uva', 'higo', 'trigo', 'maiz', 'menta', 'salvia', 'romero', 'tomillo',
  // objetos y tango
  'foco', 'poder', 'farol', 'puente', 'ancla', 'vela', 'faro', 'brujula', 'timon', 'reloj', 'llave', 'campana', 'guitarra',
  'violin', 'piano', 'bandoneon', 'tango', 'milonga', 'vals', 'compas', 'ritmo', 'acorde', 'sombra', 'espejo', 'cuadro',
  'mapa', 'barco', 'tren', 'globo',
  // colores y cualidades
  'rojo', 'azul', 'verde', 'dorado', 'plata', 'negro', 'blanco', 'claro', 'suave', 'fuerte', 'rapido', 'bravo', 'noble',
  'sabio', 'feliz', 'alegre', 'dulce',
];

export const ALIAS_REGEX = /^[a-z]{3,10}\.[a-z]{3,10}$/;

/** Extensiones de archivo: un alias como "foco.css" lo serviría el hosting como archivo (o daría 404), no la página. */
export const FILE_EXTENSIONS: readonly string[] = ['css', 'js', 'mjs', 'png', 'jpg', 'jpeg', 'gif', 'svg', 'ico', 'webp', 'avif', 'json', 'html', 'htm', 'txt', 'xml', 'pdf', 'map', 'mp4', 'webm', 'woff', 'woff2', 'ttf', 'otf', 'zip', 'csv'];

export const isValidAlias = (s: string): boolean =>
  ALIAS_REGEX.test(s) && !FILE_EXTENSIONS.includes(s.split('.')[1]);

/**
 * Lleva lo que escribió o dictó la persona a la forma canónica: minúsculas, sin tildes, y espacio o barra como separador
 * ("Foco Toró", "FOCO.toro" → "foco.toro"). El guion NO es separador: un código viejo (HOT-123) nunca lleva punto y un
 * alias siempre, y así los dos no se confunden. No valida: usar isValidAlias.
 */
export function normalizeAlias(input: string): string {
  return input
    .trim()
    .toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[\s/]+/g, '.')
    .replace(/[^a-z.]/g, '')
    .replace(/\.{2,}/g, '.')
    .replace(/^\.|\.$/g, '');
}

/** Alias al azar de dos palabras distintas que no esté ocupado. `rng` entra por parámetro para poder probarlo. */
export function generateAlias(isTaken: (alias: string) => boolean, rng: () => number = Math.random, maxTries = 500): string {
  const n = ALIAS_WORDS.length;
  for (let i = 0; i < maxTries; i++) {
    const a = ALIAS_WORDS[Math.floor(rng() * n)];
    const b = ALIAS_WORDS[Math.floor(rng() * n)];
    if (a === b) continue;
    const alias = `${a}.${b}`;
    if (!isTaken(alias)) return alias;
  }
  throw new Error('No se pudo generar un alias libre.');
}
