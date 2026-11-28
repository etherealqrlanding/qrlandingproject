// Ticket que arma el asistente para que el admin lo suba al tablero del equipo (sin base ni config:
// testeado en ticket.test.ts). El modelo completa campos; el formato lo pone este código, así todos los
// tickets llegan iguales. Es a propósito CORTO: un dev lo tiene que leer en menos de un minuto.
import { z } from 'zod';

const TIPOS = { error: 'BUG', mejora: 'MEJORA', funcionalidad: 'FEATURE' } as const;
const PRIORIDADES = { alta: 'Alta', media: 'Media', baja: 'Baja' } as const;

// Los topes son holgados respecto de la guía que se le da al modelo, para no rechazar por poco.
const texto = (max: number) => z.string().trim().min(3).max(max);
const lista = (max: number) => z.array(texto(260)).max(max);

export const ticketSchema = z.object({
  tipo: z.enum(['error', 'mejora', 'funcionalidad']),
  titulo: texto(110),
  prioridad: z.enum(['alta', 'media', 'baja']),
  area: texto(60),
  que_pasa: texto(450),
  causa: texto(450),
  cambios: lista(4).min(1),
  donde: texto(260),
  criterios: lista(3).min(1),
  notas: lista(2).optional(),
  verificado_en_el_sistema: z.boolean(),
});

export type Ticket = z.infer<typeof ticketSchema>;

const STRING = (description: string) => ({ type: 'string', description });
const LIST = (description: string) => ({ type: 'array', items: { type: 'string' }, description });

/** Esquema que ve el modelo (mismos campos que ticketSchema; lo controla el test). */
export const ticketInputSchema = {
  type: 'object' as const,
  properties: {
    tipo: { type: 'string', enum: ['error', 'mejora', 'funcionalidad'] },
    titulo: STRING('Qué falla o qué se quiere, en menos de 80 caracteres.'),
    prioridad: { type: 'string', enum: ['alta', 'media', 'baja'], description: 'alta si afecta cobros, plata, cupos o impide vender.' },
    area: STRING('Área: Órdenes, Cupos, Liquidaciones, Portal del recomendador, Venta pública, etc.'),
    que_pasa: STRING('Qué pasa hoy y cómo se ve, en 1 o 2 frases.'),
    causa: STRING('En un error: por qué pasa, en 1 o 2 frases (si no la encontraste, decilo). En una mejora o función: qué necesidad resuelve.'),
    cambios: LIST('Qué hay que hacer: 1 a 4 puntos de una línea.'),
    donde: STRING('Dónde va el cambio, en una línea y con palabras: pantalla y parte del sistema. Sin archivos ni nombres internos.'),
    criterios: LIST('Listo cuando…: 1 a 3 comprobaciones de una línea.'),
    notas: LIST('Opcional, hasta 2: caso para revisar (código de orden o de recomendador, sin datos personales) o decisión pendiente.'),
    verificado_en_el_sistema: { type: 'boolean', description: 'true solo si la causa la comprobaste en el código o en los datos.' },
  },
  required: ['tipo', 'titulo', 'prioridad', 'area', 'que_pasa', 'causa', 'cambios', 'donde', 'criterios', 'verificado_en_el_sistema'],
};

export function formatTicket(t: Ticket, ctx: { entorno: string; fecha: Date }): { titulo: string; cuerpo: string } {
  const fecha = ctx.fecha.toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'America/Argentina/Buenos_Aires' });
  const oneLine = (s: string) => s.replace(/\s*\n\s*/g, ' ');
  const section = (title: string, body: string) => `### ${title}\n${body}`;
  const bullets = (items: string[]) => items.map((i) => `- ${oneLine(i)}`).join('\n');
  const cuerpo = [
    `**Prioridad:** ${PRIORIDADES[t.prioridad]} · **Área:** ${oneLine(t.area)} · **Entorno:** ${ctx.entorno} · **Fecha:** ${fecha}`,
    section('Qué pasa', t.que_pasa),
    section(t.tipo === 'error' ? 'Por qué' : 'Para qué', t.causa),
    section('Qué hacer', `${bullets(t.cambios)}\n\n**Dónde:** ${oneLine(t.donde)}`),
    section('Listo cuando', bullets(t.criterios)),
    ...(t.notas?.length ? [section('Notas', bullets(t.notas))] : []),
    `_Armado por el asistente. ${t.verificado_en_el_sistema ? 'Causa verificada en el sistema.' : 'Causa SIN verificar: confirmarla antes de cambiar nada.'}_`,
  ].join('\n\n');
  return { titulo: `[${TIPOS[t.tipo]}] ${oneLine(t.titulo)}`, cuerpo };
}

/**
 * El identificador del reporte usa el número que Trello le da a la tarjeta en el tablero: es único
 * aunque los tickets vengan de distintos entornos. "[BUG] Falla X" + 12 → "BUG-12 · Falla X".
 */
export function codedTitle(titulo: string, numero: number): { code: string; name: string } {
  const m = /^\[([A-Z]+)\]\s*(.*)$/s.exec(titulo);
  const code = `${m?.[1] ?? 'TICKET'}-${numero}`;
  return { code, name: `${code} · ${m?.[2] ?? titulo}` };
}
