// Filtro de salida del asistente (sin base ni config: testeado en outputGuard.test.ts).
//
// El asistente explica con palabras cómo funciona el sistema, pero no muestra código ni archivos. La
// regla está en sus instrucciones; esto es la red de seguridad por si el modelo se equivoca. Oculta lo
// que se reconoce sin dudas (bloques de código, rutas y nombres de archivo, identificadores entre
// comillas invertidas) y no toca datos del negocio: códigos de orden y de recomendador, emails y links.

const CODIGO_OCULTO = '_(No muestro código.)_';
const ARCHIVO_OCULTO = '(archivo interno)';
const DETALLE_OCULTO = '(detalle interno)';

// Bloques ``` o ~~~. Uno sin cerrar (la respuesta llega de a pedazos) se oculta hasta el final.
const BLOQUE = /(```|~~~)[\s\S]*?(?:\1|$)/g;
const RUTA_DEL_REPO = /(?:\/?workspace\/repo\b\/?|(?<![\w@.-])(?:\.\/)?(?:api|apps|src|scripts|migrations|node_modules|\.claude)\/)[\w./[\]*-]*[\w\]*/]?/g;
const NOMBRE_DE_ARCHIVO = /(?<![\w@./-])(?!(?:node|next|react|vue)\.js\b)[\w-]+(?:\.[\w-]+)*\.(?:tsx?|mts|cts|jsx?|mjs|cjs|sql|json|md|ya?ml|toml|sh|css|env)(?![\w@]|\.\w)/gi;
const ARCHIVO_ENV = /(?<![\w@.])\.env(?:\.[a-z]+)*(?!\w)/gi;
const EN_LINEA = /`([^`\n]+)`/g;
// Una llamada (algo()), un nombreCompuesto, un nombre_compuesto o una CONSTANTE_INTERNA.
const PARECE_IDENTIFICADOR = /^(?:[\w.]+\([^)]*\)|[a-z]+(?:[A-Z][a-z0-9]*)+|[a-z][a-z0-9]*(?:_[a-z0-9]+)+|[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+|(?:SELECT|UPDATE|INSERT|DELETE)\s.+)$/;

export function hideCode(text: string): string {
  return text
    .replace(BLOQUE, CODIGO_OCULTO)
    .replace(EN_LINEA, (todo, adentro: string) => (PARECE_IDENTIFICADOR.test(adentro.trim()) ? DETALLE_OCULTO : todo))
    .replace(RUTA_DEL_REPO, ARCHIVO_OCULTO)
    .replace(NOMBRE_DE_ARCHIVO, ARCHIVO_OCULTO)
    .replace(ARCHIVO_ENV, ARCHIVO_OCULTO);
}
