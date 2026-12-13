import { useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import { ArrowDown, ArrowUp, RotateCcw } from 'lucide-react'
import { MAX_MESSAGE, type Message, type Snapshot } from '../../shared/types'
import { action, useChat } from './store'
import { formatDay, formatTime, Postmark } from './ui'

const dayKey = (ts: number) => new Date(ts).toDateString()

export function ChatView({ snapshot }: { snapshot: Snapshot }) {
  const { messages, settings, paused, typing, retryMessageId } = snapshot
  const [nearBottom, setNearBottom] = useState(true)
  const list = useRef<HTMLDivElement>(null)
  const bottom = useRef(true)
  const lastUser = messages.findLast(message => message.role === 'user')?.id
  useLayoutEffect(() => { if (bottom.current && list.current) list.current.scrollTop = list.current.scrollHeight }, [messages.length, typing, retryMessageId])

  return <main className="chat" aria-label="Conversación">
    <div className="message-list" ref={list} onScroll={() => {
      if (!list.current) return
      bottom.current = list.current.scrollHeight - list.current.scrollTop - list.current.clientHeight < 72
      setNearBottom(bottom.current)
    }}>
      {!messages.length && <div className="empty-chat"><Postmark name={settings.name} /><h1>El silencio también<br />es parte del chat.</h1>
        <p>{paused ? 'La conversación está en pausa.' : `Puedes escribirle a ${settings.name} o esperar a que te escriba por su cuenta.`}</p>
      </div>}
      {!!messages.length && <div className="transcript" role="log" aria-label="Mensajes" aria-relevant="additions">
        {messages.map((message, index) => <MessageBubble key={message.id} message={message}
          day={index === 0 || dayKey(message.ts) !== dayKey(messages[index - 1].ts)}
          receipt={message.id === lastUser} retry={message.id === retryMessageId} name={settings.name} />)}
      </div>}
      {typing && <div className="typing" aria-label={`${settings.name} está escribiendo`} role="status"><i /><i /><i /></div>}
    </div>
    {!nearBottom && <button className="jump secondary" title="Ir al último mensaje" aria-label="Ir al último mensaje" onClick={() => {
      if (list.current) list.current.scrollTop = list.current.scrollHeight
    }}><ArrowDown size={17} /></button>}
    <Composer name={settings.name} paused={paused} afterSend={() => { bottom.current = true; setNearBottom(true) }} />
  </main>
}

function MessageBubble({ message, day, receipt, retry, name }: { message: Message; day: boolean; receipt: boolean; retry: boolean; name: string }) {
  return <>{day && <div className="day-divider"><time dateTime={new Date(message.ts).toISOString()}>{dayKey(message.ts) === dayKey(Date.now()) ? 'Hoy' : formatDay(message.ts)}</time></div>}
    <div className={`message-row ${message.role}`}>
      <div className="bubble"><span className="sr-only">{message.role === 'user' ? 'Tú' : name}: </span>{message.text}</div>
      <div className="message-meta"><time dateTime={new Date(message.ts).toISOString()}>{formatTime(message.ts)}</time>
        {receipt && <span>{message.readAt ? 'visto' : 'entregado'}</span>}
        {retry && <button className="text-button" onClick={() => void action(window.autochat.retry)}><RotateCcw size={12} /> Reintentar</button>}
      </div>
    </div></>
}

function Composer({ name, paused, afterSend }: { name: string; paused: boolean; afterSend(): void }) {
  const draft = useChat(state => state.draft)
  const setDraft = useChat(state => state.setDraft)
  const [busy, setBusy] = useState(false)
  const form = useRef<HTMLFormElement>(null)
  const box = useRef<HTMLTextAreaElement>(null)
  useLayoutEffect(() => {
    const input = box.current
    if (!input) return
    input.style.height = '0px'
    input.style.height = `${Math.min(118, input.scrollHeight)}px`
  }, [draft])
  async function send(event: FormEvent) {
    event.preventDefault()
    const text = draft.trim()
    if (busy || !text) return
    setBusy(true)
    afterSend()
    if (await action(() => window.autochat.send(text)) && useChat.getState().draft === draft) setDraft('')
    setBusy(false)
    box.current?.focus()
  }
  return <div className="composer-wrap">
    {paused && <div className="composer-note">Tus mensajes se guardan hasta que reanudes.</div>}
    <form ref={form} className="composer" onSubmit={event => void send(event)}>
      <textarea ref={box} value={draft} maxLength={MAX_MESSAGE} rows={1} aria-label={`Mensaje para ${name}`} placeholder={`Escríbele a ${name}…`}
        onChange={event => setDraft(event.target.value)} onKeyDown={event => {
          if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); form.current?.requestSubmit() }
        }} />
      <button className="send-button" type="submit" aria-label="Enviar mensaje" title="Enviar mensaje" disabled={!draft.trim() || busy}><ArrowUp size={20} /></button>
    </form>
  </div>
}
