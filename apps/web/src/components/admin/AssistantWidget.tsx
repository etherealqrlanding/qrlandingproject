// Asistente IA del panel: botón flotante + chat. Fase 1, SOLO LECTURA: consulta órdenes, cupos,
// liquidaciones y el estado del sistema, y explica las reglas del negocio. No modifica nada.
// Solo se muestra a super_admin y admin, y solo si el asistente está configurado en el entorno.
import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { assistantStatus, assistantConversationMessages, streamAssistantChat, type AssistantStreamEvent } from '../../lib/adminApi';
import { parseMarkdown, type Inline } from '../../lib/miniMarkdown';

// Respuestas con formato (títulos, listas, tablas, negrita). Se arman elementos de React a partir
// de miniMarkdown, nunca HTML crudo: un dato de un cliente no puede inyectar nada en la página.
function renderInline(nodes: Inline[]): ReactNode {
  return nodes.map((n, i) => {
    if (n.t === 'text') return <Fragment key={i}>{n.v}</Fragment>;
    if (n.t === 'bold') return <strong key={i} className="font-semibold text-cream">{renderInline(n.v)}</strong>;
    if (n.t === 'italic') return <em key={i}>{renderInline(n.v)}</em>;
    return <code key={i} className="rounded bg-ink px-1 py-0.5 text-[0.9em] text-gold-soft">{n.v}</code>;
  });
}

function AssistantMarkdown({ text }: { text: string }) {
  return (
    <div className="space-y-3 text-[15px] leading-relaxed text-cream/90">
      {parseMarkdown(text).map((b, i) => {
        if (b.t === 'heading') {
          return <p key={i} className={`font-semibold text-gold-soft ${b.level === 1 ? 'text-base' : 'text-[15px]'}`}>{renderInline(b.v)}</p>;
        }
        if (b.t === 'p') return <p key={i}>{renderInline(b.v)}</p>;
        if (b.t === 'ul' || b.t === 'ol') {
          const List = b.t === 'ul' ? 'ul' : 'ol';
          return (
            <List key={i} className={`space-y-1 pl-5 ${b.t === 'ul' ? 'list-disc' : 'list-decimal'} marker:text-gold-soft`}>
              {b.items.map((it, j) => <li key={j}>{renderInline(it)}</li>)}
            </List>
          );
        }
        return (
          <div key={i} className="overflow-x-auto rounded-lg border border-gold/15">
            <table className="w-full text-sm">
              <thead className="bg-gold/10 text-left text-gold-soft">
                <tr>{b.head.map((c, j) => <th key={j} className="px-3 py-2 font-semibold">{renderInline(c)}</th>)}</tr>
              </thead>
              <tbody>
                {b.rows.map((r, j) => (
                  <tr key={j} className="border-t border-gold/10">
                    {r.map((c, k) => <td key={k} className="px-3 py-2 align-top">{renderInline(c)}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      })}
    </div>
  );
}

interface ChatMessage {
  role: 'user' | 'assistant';
  text: string;
  tools?: string[];
  error?: boolean;
}

// Nombres legibles de las consultas que hace el asistente (se muestran mientras trabaja).
const TOOL_LABELS: Record<string, string> = {
  resumen_negocio: 'Mirando el resumen del negocio',
  buscar_ordenes: 'Buscando órdenes',
  detalle_orden: 'Revisando la orden',
  disponibilidad: 'Revisando cupos',
  recomendador: 'Revisando al recomendador',
  eventos_a_revisar: 'Buscando eventos a revisar',
  estado_sistema: 'Revisando el estado del sistema',
  read: 'Revisando el código',
  grep: 'Revisando el código',
  glob: 'Revisando el código',
};

const SUGERENCIAS = [
  '¿Cómo venimos hoy?',
  '¿Hay algo raro en las últimas 48 horas?',
  '¿Cuántos lugares quedan para el sábado?',
  '¿Cómo se calcula la comisión en efectivo?',
];

// En el navegador se guarda SOLO el id de la conversación, nunca los mensajes (traen datos de
// clientes y la compu del panel puede ser compartida). Al recargar, los mensajes se piden a la API.
const STORAGE_KEY = 'tangoqr.asistente.conversacion';

export default function AssistantWidget({ role }: { role: string }) {
  const [enabled, setEnabled] = useState(false);
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [conversationId, setConversationId] = useState<string | undefined>();
  const scrollRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (role !== 'super_admin' && role !== 'admin') return;
    assistantStatus().then((s) => setEnabled(s.configured)).catch(() => setEnabled(false));
  }, [role]);

  // Reabrir la última conversación al recargar (lectura del historial: sin costo de tokens).
  useEffect(() => {
    if (!enabled) return;
    const saved = localStorage.getItem(STORAGE_KEY);
    if (!saved) return;
    assistantConversationMessages(saved)
      .then((msgs) => {
        setConversationId(saved);
        setMessages(msgs.map((m) => ({ role: m.role, text: m.text, tools: m.tools })));
      })
      .catch(() => localStorage.removeItem(STORAGE_KEY)); // borrada o de otro admin: se empieza de cero
  }, [enabled]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight });
  }, [messages]);

  if (!enabled) return null;

  const updateLast = (fn: (m: ChatMessage) => ChatMessage) =>
    setMessages((prev) => (prev.length ? [...prev.slice(0, -1), fn(prev[prev.length - 1])] : prev));

  const send = async (text: string) => {
    const message = text.trim();
    if (!message || busy) return;
    setInput('');
    setBusy(true);
    setMessages((prev) => [...prev, { role: 'user', text: message }, { role: 'assistant', text: '', tools: [] }]);
    // Texto en vivo: los deltas van armando un borrador por mensaje; el mensaje completo lo reemplaza.
    const drafts = new Map<string, string>();
    const finals = new Map<string, string>();
    const render = () => updateLast((m) => ({
      ...m,
      text: [...new Set([...finals.keys(), ...drafts.keys()])].map((id) => finals.get(id) ?? drafts.get(id) ?? '').join('\n\n'),
    }));
    const onEvent = (ev: AssistantStreamEvent) => {
      if (ev.type === 'conversation') { setConversationId(ev.id); localStorage.setItem(STORAGE_KEY, ev.id); }
      else if (ev.type === 'delta') { drafts.set(ev.id, (drafts.get(ev.id) ?? '') + ev.text); render(); }
      else if (ev.type === 'message') { finals.set(ev.id, ev.text); render(); }
      else if (ev.type === 'tool') updateLast((m) => ({ ...m, tools: [...(m.tools ?? []), ev.name] }));
      else if (ev.type === 'error') updateLast((m) => ({ ...m, text: m.text ? `${m.text}\n\n${ev.message}` : ev.message, error: !m.text }));
    };
    const abort = new AbortController();
    abortRef.current = abort;
    try {
      await streamAssistantChat({ message, conversation_id: conversationId }, onEvent, abort.signal);
    } catch (err) {
      if (!abort.signal.aborted) updateLast((m) => ({ ...m, text: (err as Error).message, error: true }));
    } finally {
      setBusy(false);
      abortRef.current = null;
    }
  };

  const nueva = () => {
    abortRef.current?.abort();
    setMessages([]);
    setConversationId(undefined);
    localStorage.removeItem(STORAGE_KEY);
  };

  return (
    <>
      {!open && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="fixed bottom-24 right-4 md:bottom-6 md:right-6 z-40 rounded-full bg-gold text-ink shadow-lg px-4 py-3 text-sm font-semibold hover:opacity-90"
          aria-label="Abrir el asistente"
        >
          ✦ Asistente
        </button>
      )}
      {open && (
        // Mobile: pantalla completa, por encima de la barra de navegación inferior.
        // Desktop: panel ancho (hasta 720 px) para leer tablas y respuestas largas cómodo.
        <div className="fixed inset-0 z-50 flex flex-col bg-ink-soft pb-[env(safe-area-inset-bottom)] md:inset-auto md:bottom-6 md:right-6 md:h-[min(85vh,860px)] md:w-[min(720px,calc(100vw-3rem))] md:rounded-xl md:border md:border-gold/30 md:pb-0 md:shadow-2xl">
          <div className="flex items-center justify-between border-b border-gold/10 px-4 py-3 pt-[max(0.75rem,env(safe-area-inset-top))] md:px-5 md:pt-3">
            <div>
              <p className="text-sm font-semibold text-cream">Asistente de Tango QR</p>
              <p className="text-[11px] text-cream/50">Solo consulta: no modifica nada</p>
            </div>
            <div className="flex gap-2">
              <button type="button" onClick={nueva} className="text-xs text-gold-soft hover:text-gold">Nueva</button>
              <button type="button" onClick={() => setOpen(false)} className="text-cream/60 hover:text-cream" aria-label="Cerrar">✕</button>
            </div>
          </div>

          <div ref={scrollRef} className="flex-1 overflow-y-auto px-4 py-4 space-y-5 md:px-6">
            {messages.length === 0 && (
              <div className="mx-auto max-w-lg space-y-2 pt-2">
                <p className="text-sm text-cream/60">Preguntame por órdenes, cupos, recomendadores, liquidaciones o cómo funciona algo.</p>
                {SUGERENCIAS.map((s) => (
                  <button key={s} type="button" onClick={() => send(s)}
                    className="block w-full text-left rounded-lg border border-gold/10 px-3 py-2 text-xs text-cream/80 hover:border-gold/30">
                    {s}
                  </button>
                ))}
              </div>
            )}
            {messages.map((m, i) => (
              <div key={i} className={m.role === 'user' ? 'text-right' : ''}>
                {m.role === 'assistant' && m.tools && m.tools.length > 0 && (
                  <p className="mb-1 text-[11px] text-gold-soft">
                    {[...new Set(m.tools)].map((t) => TOOL_LABELS[t] ?? t).join(' · ')}
                  </p>
                )}
                {m.role === 'user' ? (
                  <div className="inline-block max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-sm bg-gold/15 px-4 py-2.5 text-left text-[15px] leading-relaxed text-cream">
                    {m.text}
                  </div>
                ) : m.error ? (
                  <div className="rounded-lg bg-red-900/30 px-4 py-3 text-sm text-red-200">{m.text}</div>
                ) : m.text ? (
                  <AssistantMarkdown text={m.text} />
                ) : (
                  <p className="text-sm text-cream/50 animate-pulse">{busy && i === messages.length - 1 ? 'Pensando…' : ''}</p>
                )}
              </div>
            ))}
          </div>

          <form
            onSubmit={(e) => { e.preventDefault(); send(input); }}
            className="flex gap-2 border-t border-gold/10 p-3 md:p-4"
          >
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={busy ? 'Respondiendo…' : 'Escribí tu pregunta'}
              disabled={busy}
              maxLength={4000}
              className="flex-1 rounded-lg bg-ink px-3 py-2.5 text-[15px] text-cream placeholder:text-cream/40 outline-none border border-gold/10 focus:border-gold/30"
            />
            <button type="submit" disabled={busy || !input.trim()}
              className="rounded-lg bg-gold px-3 py-2 text-sm font-semibold text-ink disabled:opacity-40">
              Enviar
            </button>
          </form>
        </div>
      )}
    </>
  );
}
