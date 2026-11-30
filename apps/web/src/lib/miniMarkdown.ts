// Markdown mínimo para las respuestas del asistente (lógica pura, testeada en miniMarkdown.test.ts).
//
// Soporta lo que el asistente usa: títulos (#), párrafos, listas (- y 1.), tablas (|), negrita,
// cursiva y `código`. NO genera HTML: devuelve una estructura que el componente convierte en
// elementos de React, así un texto que venga de la base (un nombre de cliente, una nota) nunca se
// interpreta como HTML ni ejecuta nada.

export type Inline =
  | { t: 'text'; v: string }
  | { t: 'bold'; v: Inline[] }
  | { t: 'italic'; v: Inline[] }
  | { t: 'code'; v: string }
  // El destino NO se valida acá: quien dibuja decide con panelLinks.ts si se puede cliquear.
  | { t: 'link'; v: Inline[]; href: string };

export type Block =
  | { t: 'heading'; level: 1 | 2 | 3; v: Inline[] }
  | { t: 'p'; v: Inline[] }
  | { t: 'ul'; items: Inline[][] }
  | { t: 'ol'; items: Inline[][] }
  | { t: 'table'; head: Inline[][]; rows: Inline[][][] };

export function parseInline(src: string): Inline[] {
  const out: Inline[] = [];
  let i = 0;
  let buf = '';
  const flush = () => { if (buf) { out.push({ t: 'text', v: buf }); buf = ''; } };
  while (i < src.length) {
    if (src[i] === '`') {
      const end = src.indexOf('`', i + 1);
      if (end > i) { flush(); out.push({ t: 'code', v: src.slice(i + 1, end) }); i = end + 1; continue; }
    }
    if (src[i] === '[') {
      const m = /^\[([^\[\]\n]+)\]\(([^()\s]+)\)/.exec(src.slice(i));
      if (m) { flush(); out.push({ t: 'link', v: parseInline(m[1]), href: m[2] }); i += m[0].length; continue; }
    }
    if (src.startsWith('**', i)) {
      const end = src.indexOf('**', i + 2);
      if (end > i + 2) { flush(); out.push({ t: 'bold', v: parseInline(src.slice(i + 2, end)) }); i = end + 2; continue; }
    }
    if ((src[i] === '*' || src[i] === '_') && src[i + 1] !== ' ' && src[i + 1] !== src[i]) {
      const end = src.indexOf(src[i], i + 1);
      // Una cursiva necesita texto pegado al cierre (evita tomar "5 * 3 * 2" como cursiva).
      if (end > i + 1 && src[end - 1] !== ' ') {
        flush(); out.push({ t: 'italic', v: parseInline(src.slice(i + 1, end)) }); i = end + 1; continue;
      }
    }
    buf += src[i];
    i += 1;
  }
  flush();
  return out;
}

const isTableRow = (l: string) => /^\s*\|.*\|\s*$/.test(l);
const isTableSep = (l: string) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(l);
const cells = (l: string) => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => parseInline(c.trim()));

export function parseMarkdown(src: string): Block[] {
  const lines = src.replace(/\r\n/g, '\n').split('\n');
  const blocks: Block[] = [];
  let para: string[] = [];
  const flushPara = () => {
    if (para.length) { blocks.push({ t: 'p', v: parseInline(para.join(' ')) }); para = []; }
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim()) { flushPara(); continue; }
    const h = /^(#{1,3})\s+(.*)$/.exec(line);
    if (h) { flushPara(); blocks.push({ t: 'heading', level: h[1].length as 1 | 2 | 3, v: parseInline(h[2]) }); continue; }
    if (isTableRow(line) && i + 1 < lines.length && isTableSep(lines[i + 1])) {
      flushPara();
      const head = cells(line);
      const rows: Inline[][][] = [];
      i += 2;
      while (i < lines.length && isTableRow(lines[i])) { rows.push(cells(lines[i])); i++; }
      i--;
      blocks.push({ t: 'table', head, rows });
      continue;
    }
    const ul = /^\s*[-*•]\s+(.*)$/.exec(line);
    const ol = /^\s*\d+[.)]\s+(.*)$/.exec(line);
    if (ul || ol) {
      flushPara();
      const kind = ul ? 'ul' : 'ol';
      const items: Inline[][] = [];
      while (i < lines.length) {
        const m = kind === 'ul' ? /^\s*[-*•]\s+(.*)$/.exec(lines[i]) : /^\s*\d+[.)]\s+(.*)$/.exec(lines[i]);
        if (!m) break;
        items.push(parseInline(m[1]));
        i++;
      }
      i--;
      blocks.push(kind === 'ul' ? { t: 'ul', items } : { t: 'ol', items });
      continue;
    }
    para.push(line.trim());
  }
  flushPara();
  return blocks;
}
