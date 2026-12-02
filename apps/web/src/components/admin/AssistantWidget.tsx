// Asistente IA del panel: botón flotante + chat. Fase 1, SOLO LECTURA: consulta órdenes, cupos,
// liquidaciones y el estado del sistema, y explica las reglas del negocio. No modifica nada.
// Solo se muestra a super_admin y admin, y solo si el asistente está configurado en el entorno.
import { Fragment, createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { assistantLink } from '../../lib/panelLinks';
import { assistantStatus, assistantConversationMessages, assistantUploadTicket, streamAssistantChat, type AssistantStreamEvent, type AssistantTicket, type AssistantUploadResult } from '../../lib/adminApi';
import { parseMarkdown, type Inline } from '../../lib/miniMarkdown';
import { buildAssistantMenu, type MenuGroup, type MenuOption } from '../../lib/assistantMenu';
import BackClose from '../BackClose';

// Respuestas con formato (títulos, listas, tablas, negrita). Se arman elementos de React a partir
// de miniMarkdown, nunca HTML crudo: un dato de un cliente no puede inyectar nada en la página.
// Al cliquear un enlace del panel el chat se cierra, para que se vea la pantalla (la charla queda).
const AlNavegar = createContext<() => void>(() => {});
const ESTILO_ENLACE = 'font-medium text-gold underline decoration-gold/50 underline-offset-2 hover:decoration-gold';

function EnlaceAsistente({ href, children }: Readonly<{ href: string; children: ReactNode }>) {
  const alNavegar = useContext(AlNavegar);
  const link = assistantLink(href);
  if (!link) return <>{children}</>;
  if (link.tipo === 'trello') return <a href={link.href} target="_blank" rel="noopener noreferrer" className={ESTILO_ENLACE}>{children} ↗</a>;
  return <Link to={link.to} onClick={alNavegar} className={ESTILO_ENLACE}>{children} →</Link>;
}

function renderInline(nodes: Inline[]): ReactNode {
  return nodes.map((n, i) => {
    if (n.t === 'text') return <Fragment key={i}>{n.v}</Fragment>;
    if (n.t === 'bold') return <strong key={i} className="font-semibold text-cream">{renderInline(n.v)}</strong>;
    if (n.t === 'italic') return <em key={i}>{renderInline(n.v)}</em>;
    if (n.t === 'link') return <EnlaceAsistente key={i} href={n.href}>{renderInline(n.v)}</EnlaceAsistente>;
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
  role: 'user' | 'assistant' | 'notice';
  text: string;
  tools?: string[];
  tickets?: AssistantTicket[];
  error?: boolean;
}

// Ticket para el equipo de desarrollo. El admin lo lee y decide: lo sube a Trello (con confirmación)
// o lo copia como título + descripción de una tarjeta.
function TicketCard({ ticket, conversationId, trello, ocupado, onSubido }: Readonly<{
  ticket: AssistantTicket; conversationId?: string; trello: boolean; ocupado: boolean;
  onSubido: (ticketId: string, resultado: AssistantUploadResult) => void;
}>) {
  const [aviso, setAviso] = useState('');
  const [paso, setPaso] = useState<'listo' | 'confirmar' | 'subiendo'>('listo');
  const [errorTrello, setErrorTrello] = useState('');
  const url = ticket.trelloUrl;
  const codigo = ticket.trelloCode;
  // Subido, el título lleva el identificador en lugar de la etiqueta: "BUG-12 · …".
  const titulo = codigo ? `${codigo} · ${ticket.titulo.replace(/^\[[A-Z]+\]\s*/, '')}` : ticket.titulo;
  const subir = () => {
    if (!conversationId) return;
    setPaso('subiendo');
    setErrorTrello('');
    assistantUploadTicket(conversationId, ticket.id)
      .then((r) => onSubido(ticket.id, r))
      .catch((e) => setErrorTrello((e as Error).message))
      .finally(() => setPaso('listo'));
  };
  const copiar = (que: string, valor: string) => {
    navigator.clipboard.writeText(valor)
      .then(() => setAviso(`${que} copiado ✓`))
      .catch(() => setAviso('No se pudo copiar: seleccioná el texto y copialo a mano.'));
  };
  const boton = 'rounded-lg border border-gold/40 px-3 py-1.5 text-xs font-semibold text-gold hover:bg-gold/10';
  return (
    <div className="mt-3 overflow-hidden rounded-xl border border-gold/30 bg-ink">
      <div className="space-y-2 border-b border-gold/15 px-4 py-3">
        <p className="text-[11px] uppercase tracking-widest text-gold-soft">Ticket para el equipo</p>
        <p className="text-sm font-semibold text-cream">{titulo}</p>
        {url ? (
          <p role="status" className="rounded-lg bg-emerald-900/30 px-3 py-2 text-sm text-emerald-300">
            ✓ {codigo ? <>Creado en Trello como <strong>{codigo}</strong></> : 'Cargado en Trello'} ·{' '}
            <a href={url} target="_blank" rel="noopener noreferrer" className="underline hover:text-emerald-300">Ver tarjeta</a>
          </p>
        ) : null}
        {errorTrello && <p role="alert" className="text-xs text-red-300">{errorTrello}</p>}
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={boton} onClick={() => copiar('Título', titulo)}>Copiar título</button>
          <button type="button" className={boton} onClick={() => copiar('Descripción', ticket.cuerpo)}>Copiar descripción</button>
          {aviso && <span role="status" className="text-xs text-cream/60">{aviso}</span>}
        </div>
      </div>
      <div className="px-4 py-3"><AssistantMarkdown text={ticket.cuerpo} /></div>
      {/* La acción va debajo del ticket: primero se lee y después se decide. */}
      {trello && conversationId && !url && (
        <div className="border-t border-gold/15 px-4 py-3">
          {paso === 'confirmar' ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm text-cream/80">¿Crear esta tarjeta en el tablero del equipo?</span>
              <button type="button" onClick={subir} className="rounded-lg bg-gold px-3 py-1.5 text-xs font-semibold text-ink">Sí, crear tarjeta</button>
              <button type="button" onClick={() => setPaso('listo')} className={boton}>Cancelar</button>
            </div>
          ) : (
            <button
              type="button"
              disabled={paso === 'subiendo' || ocupado}
              onClick={() => setPaso('confirmar')}
              className="rounded-lg bg-gold px-4 py-2 text-sm font-semibold text-ink disabled:opacity-40"
            >
              {paso === 'subiendo' ? 'Subiendo…' : 'Subir a Trello'}
            </button>
          )}
        </div>
      )}
    </div>
  );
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
  consultar_datos: 'Consultando los datos',
  armar_ticket: 'Armando el ticket',
  consultar_tablero: 'Mirando el tablero',
  read: 'Revisando el código',
  grep: 'Revisando el código',
  glob: 'Revisando el código',
};

// Menú de inicio: primero el tema, después la consulta. También se abre en medio de una conversación.
function AssistantMenu({ grupos, onElegir }: Readonly<{ grupos: MenuGroup[]; onElegir: (opcion: MenuOption) => void }>) {
  const [abierto, setAbierto] = useState<string | null>(null);
  const grupo = grupos.find((g) => g.id === abierto);
  if (grupo) {
    return (
      <div className="space-y-2">
        <button type="button" onClick={() => setAbierto(null)} className="text-xs text-gold-soft hover:text-gold">← Todos los temas</button>
        <p className="text-sm font-semibold text-cream">{grupo.icono} {grupo.titulo}</p>
        {grupo.opciones.map((o) => (
          <button key={o.texto} type="button" onClick={() => onElegir(o)}
            className="flex w-full items-center justify-between gap-3 rounded-lg border border-gold/15 px-3 py-2.5 text-left text-sm text-cream/90 hover:border-gold/40 hover:bg-gold/5">
            <span>{o.texto}</span>
            <span className="shrink-0 text-xs text-cream/40">{o.completar ? 'completar ✎' : '→'}</span>
          </button>
        ))}
      </div>
    );
  }
  return (
    <div className="grid grid-cols-2 gap-2">
      {grupos.map((g) => (
        <button key={g.id} type="button" onClick={() => setAbierto(g.id)}
          className="rounded-xl border border-gold/15 p-3 text-left hover:border-gold/40 hover:bg-gold/5 last:odd:col-span-2">
          <span className="block text-lg" aria-hidden="true">{g.icono}</span>
          <span className="block text-sm font-semibold text-cream">{g.titulo}</span>
          <span className="block text-[11px] leading-snug text-cream/50">{g.detalle}</span>
        </button>
      ))}
    </div>
  );
}

// El personaje de Claude en su naranja, dibujado en píxeles para el encabezado.
const NARANJA_CLAUDE = '#D97757';

function RobotClaude({ className, cuerpo = NARANJA_CLAUDE, ojos = '#14100e' }: Readonly<{ className?: string; cuerpo?: string; ojos?: string }>) {
  return (
    <svg viewBox="0 0 18 14" className={className} shapeRendering="crispEdges" aria-hidden="true">
      <path fill={cuerpo} d="M3 0h12v4h3v4h-3v3h-1v3h-1v-3h-1v3h-1v-3H7v3H6v-3H5v3H4v-3H3V8H0V4h3z" />
      <path fill={ojos} d="M5 3h1v3H5zM12 3h1v3h-1z" />
    </svg>
  );
}

const AVISO_RENOVADA = 'El asistente se actualizó: desde acá es una conversación nueva y no recuerda lo anterior.';

// En el navegador se guarda SOLO el id de la conversación, nunca los mensajes (traen datos de
// clientes y la compu del panel puede ser compartida). Al recargar, los mensajes se piden a la API.
const STORAGE_KEY = 'tangoqr.asistente.conversacion';

export default function AssistantWidget({ role }: { role: string }) {
  const [enabled, setEnabled] = useState(false);
  const [trello, setTrello] = useState(false);
  const [modelo, setModelo] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [conversationId, setConversationId] = useState<string | undefined>();
  const [menu, setMenu] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (role !== 'super_admin' && role !== 'admin') return;
    assistantStatus()
      .then((s) => { setEnabled(s.configured); setTrello(Boolean(s.trello)); setModelo(s.model ?? null); })
      .catch(() => setEnabled(false));
  }, [role]);

  // Reabrir la última conversación al recargar (lectura del historial: sin costo de tokens).
  useEffect(() => {
    if (!enabled) return;
    const saved = localStorage.getItem(STORAGE_KEY);
    if (!saved) return;
    assistantConversationMessages(saved)
      .then((msgs) => {
        setConversationId(saved);
        setMessages(msgs.map((m) => ({ role: m.role, text: m.text, tools: m.tools, tickets: m.tickets })));
      })
      .catch(() => localStorage.removeItem(STORAGE_KEY)); // borrada o de otro admin: se empieza de cero
  }, [enabled]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight });
  }, [messages, menu]);

  if (!enabled) {
    // Solo en desarrollo y para quien lo usaría: se deja el botón a la vista, apagado, para poder revisar el diseño
    // aunque la API local no tenga las claves del asistente. En develop y prod no aparece si no está configurado.
    if (import.meta.env.DEV && (role === 'super_admin' || role === 'admin')) {
      return (
        <button
          type="button"
          disabled
          title="Asistente no configurado en este entorno (falta ANTHROPIC_API_KEY, ASSISTANT_AGENT_ID o ASSISTANT_ENVIRONMENT_ID en api/.env)"
          aria-label="Asistente no configurado en este entorno"
          className="fixed bottom-[calc(5.5rem+env(safe-area-inset-bottom,0px))] right-4 md:bottom-6 md:right-6 z-30 flex h-14 w-14 cursor-not-allowed items-center justify-center rounded-full border border-dashed border-gold/40 bg-ink-soft text-gold/50 opacity-70 md:h-auto md:w-auto md:gap-2 md:rounded-2xl md:py-2.5 md:pl-3.5 md:pr-4 md:text-sm md:font-semibold"
        >
          <RobotClaude className="h-6 w-8 shrink-0 md:h-5 md:w-[26px]" cuerpo="currentColor" ojos="#1a1612" />
          <span className="hidden md:inline">Asistente (sin configurar)</span>
        </button>
      );
    }
    return null;
  }

  const updateLast = (fn: (m: ChatMessage) => ChatMessage) =>
    setMessages((prev) => (prev.length ? [...prev.slice(0, -1), fn(prev[prev.length - 1])] : prev));

  const send = async (text: string) => {
    const message = text.trim();
    if (!message || busy) return;
    setInput('');
    setMenu(false);
    setBusy(true);
    setMessages((prev) => [...prev, { role: 'user', text: message }, { role: 'assistant', text: '', tools: [] }]);
    // Texto en vivo: cada evento trae el mensaje completo hasta ese momento (ya filtrado por la API).
    const texts = new Map<string, string>();
    const onEvent = (ev: AssistantStreamEvent) => {
      if (ev.type === 'conversation') { setConversationId(ev.id); localStorage.setItem(STORAGE_KEY, ev.id); }
      // El aviso va antes de la pregunta recién enviada, que ya es de la conversación nueva.
      else if (ev.type === 'renewed') setMessages((prev) => [...prev.slice(0, -2), { role: 'notice', text: AVISO_RENOVADA }, ...prev.slice(-2)]);
      else if (ev.type === 'message') {
        texts.set(ev.id, ev.text);
        updateLast((m) => ({ ...m, text: [...texts.values()].join('\n\n') }));
      }
      else if (ev.type === 'ticket') updateLast((m) => ({ ...m, tickets: [...(m.tickets ?? []).filter((t) => t.id !== ev.id), ev] }));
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

  // El ticket queda marcado como subido y la conversación suma la confirmación con su identificador.
  const marcarSubido = (ticketId: string, r: AssistantUploadResult) => {
    const nombre = r.code ?? 'El ticket';
    setMessages((prev) => [
      ...prev.map((m) => (m.tickets
        ? { ...m, tickets: m.tickets.map((t) => (t.id === ticketId ? { ...t, trelloUrl: r.url, trelloCode: r.code ?? undefined } : t)) }
        : m)),
      { role: 'notice', text: r.yaExistia ? `${nombre} ya estaba cargado en el tablero del equipo.` : `✓ Se creó ${nombre} en el tablero del equipo.` },
    ]);
  };

  // Una opción que espera un dato queda escrita en el cuadro para completarla; las demás se envían.
  const elegir = (opcion: MenuOption) => {
    if (!opcion.completar) { send(opcion.pregunta); return; }
    setInput(opcion.pregunta);
    setMenu(false);
    inputRef.current?.focus();
  };
  const grupos = buildAssistantMenu(new Date(), { tablero: trello });

  const nueva = () => {
    setMenu(false);
    setInput('');
    abortRef.current?.abort();
    setMessages([]);
    setConversationId(undefined);
    localStorage.removeItem(STORAGE_KEY);
  };

  return (
    <AlNavegar.Provider value={() => setOpen(false)}>
      {!open && (
        // z-30: por debajo de la barra inferior (z-40), para que su menú "Más" lo tape.
        // Celular: solo el robot de Claude, en un botón redondo dorado; desde tablet suma el texto.
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="fixed bottom-[calc(5.5rem+env(safe-area-inset-bottom,0px))] right-4 md:bottom-6 md:right-6 z-30 flex h-14 w-14 items-center justify-center rounded-full border border-gold-soft/60 bg-gradient-to-b from-gold-soft to-gold text-ink shadow-[inset_0_1px_0_rgba(255,255,255,0.35),0_10px_24px_-8px_rgba(200,168,90,0.8)] ring-4 ring-ink/70 transition duration-150 hover:brightness-105 active:scale-95 md:h-auto md:w-auto md:gap-2 md:rounded-2xl md:py-2.5 md:pl-3.5 md:pr-4 md:text-sm md:font-semibold md:ring-0"
          aria-label="Abrir el asistente"
          title="Asistente"
        >
          {/* Sobre el dorado, el robot va oscuro y con los ojos del color del botón. */}
          <RobotClaude className="h-6 w-8 shrink-0 md:h-5 md:w-[26px]" cuerpo="currentColor" ojos="#c8a85a" />
          <span className="hidden md:inline">Asistente</span>
        </button>
      )}
      {open && (
        // Mobile: pantalla completa, por encima de la barra de navegación inferior.
        // Desktop: panel ancho (hasta 720 px) para leer tablas y respuestas largas cómodo.
        <div className="fixed inset-0 z-50 flex flex-col bg-ink-soft pb-[env(safe-area-inset-bottom)] md:inset-auto md:bottom-6 md:right-6 md:h-[min(85vh,860px)] md:w-[min(720px,calc(100vw-3rem))] md:rounded-xl md:border md:border-gold/30 md:pb-0 md:shadow-2xl">
          <BackClose onClose={() => setOpen(false)} />
          <div className="flex items-center justify-between border-b border-gold/10 px-4 py-3 pt-[max(0.75rem,env(safe-area-inset-top))] md:px-5 md:pt-3">
            <div className="flex min-w-0 items-center gap-3">
              <RobotClaude className="h-8 w-10 shrink-0" />
              <div className="min-w-0">
                <p className="text-sm font-semibold text-cream">Asistente de Tango QR</p>
                <p className="flex flex-wrap items-center gap-x-1.5 text-[11px] text-cream/50">
                  <span className="font-semibold" style={{ color: NARANJA_CLAUDE }}>{modelo ?? 'Claude'}</span>
                  <span aria-hidden="true">·</span>
                  <span>Solo consulta: no modifica nada</span>
                </p>
              </div>
            </div>
            <div className="flex shrink-0 items-center">
              <button type="button" onClick={nueva}
                className="rounded-lg border border-gold/30 px-3 py-2 text-xs font-semibold text-gold-soft hover:bg-gold/10 hover:text-gold">
                Nueva
              </button>
              {/* Separado de "Nueva" con una línea y bien grande: cerrar no tiene que empezar otra charla por error. */}
              <span className="mx-3 h-8 w-px bg-gold/15 md:mx-4" aria-hidden="true" />
              <button type="button" onClick={() => setOpen(false)} aria-label="Cerrar" title="Cerrar (la conversación se guarda)"
                className="-mr-1 flex h-11 w-11 items-center justify-center rounded-full bg-cream/10 text-cream hover:bg-cream/20">
                <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden="true">
                  <path d="M6 6l12 12M18 6L6 18" />
                </svg>
              </button>
            </div>
          </div>

          <div ref={scrollRef} className="flex-1 overflow-y-auto px-4 py-4 space-y-5 md:px-6">
            {messages.length === 0 && (
              <div className="mx-auto max-w-lg space-y-3 pt-2">
                <p className="text-sm text-cream/60">¿En qué te ayudo? Elegí un tema o escribime directamente.</p>
                <AssistantMenu grupos={grupos} onElegir={elegir} />
              </div>
            )}
            {messages.map((m, i) => (
              <div key={i} className={m.role === 'user' ? 'text-right' : ''}>
                {m.role === 'assistant' && m.tools && m.tools.length > 0 && (
                  <p className="mb-1 text-[11px] text-gold-soft">
                    {[...new Set(m.tools)].map((t) => TOOL_LABELS[t] ?? t).join(' · ')}
                  </p>
                )}
                {m.role === 'notice' ? (
                  <p role="status" className="border-t border-gold/20 pt-3 text-center text-xs text-gold-soft">{m.text}</p>
                ) : m.role === 'user' ? (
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
                {m.tickets?.map((t) => (
                  <TicketCard key={t.id} ticket={t} conversationId={conversationId} trello={trello} ocupado={busy} onSubido={marcarSubido} />
                ))}
              </div>
            ))}
            {menu && messages.length > 0 && !busy && (
              <div className="mx-auto max-w-lg border-t border-gold/20 pt-3">
                <AssistantMenu grupos={grupos} onElegir={elegir} />
              </div>
            )}
          </div>

          <form
            onSubmit={(e) => { e.preventDefault(); send(input); }}
            className="flex gap-2 border-t border-gold/10 p-3 md:p-4"
          >
            {messages.length > 0 && (
              <button type="button" onClick={() => setMenu((v) => !v)} disabled={busy} aria-expanded={menu}
                aria-label="Menú de consultas rápidas" title="Consultas rápidas"
                className="rounded-lg border border-gold/20 px-3 text-lg text-gold hover:bg-gold/10 disabled:opacity-40">
                ☰
              </button>
            )}
            <input
              ref={inputRef}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={busy ? 'Respondiendo…' : 'Escribí tu pregunta'}
              disabled={busy}
              maxLength={4000}
              className="min-w-0 flex-1 rounded-lg bg-ink px-3 py-2.5 text-[15px] text-cream placeholder:text-cream/40 outline-none border border-gold/10 focus:border-gold/30"
            />
            <button type="submit" disabled={busy || !input.trim()}
              className="rounded-lg bg-gold px-3 py-2 text-sm font-semibold text-ink disabled:opacity-40">
              Enviar
            </button>
          </form>
        </div>
      )}
    </AlNavegar.Provider>
  );
}
