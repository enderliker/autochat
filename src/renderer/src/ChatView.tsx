import { useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import { ArrowDown, ArrowUp, RotateCcw } from 'lucide-react'
import { MAX_MESSAGE, type Language, type Message, type Snapshot } from '../../shared/types'
import { interpolate, useText } from './i18n'
import { action, useChat } from './store'
import { formatDay, formatTime, Postmark } from './ui'

const dayKey = (ts: number) => new Date(ts).toDateString()

export function ChatView({ snapshot }: { snapshot: Snapshot }) {
  const { messages, settings, paused, typing, retryMessageId } = snapshot
  const text = useText()
  const [nearBottom, setNearBottom] = useState(true)
  const list = useRef<HTMLDivElement>(null)
  const bottom = useRef(true)
  const lastUser = messages.findLast(message => message.role === 'user')?.id
  useLayoutEffect(() => { if (bottom.current && list.current) list.current.scrollTop = list.current.scrollHeight }, [messages.length, typing, retryMessageId])

  return <main className="chat" aria-label={text.chat}>
    <div className="message-list" ref={list} onScroll={() => {
      if (!list.current) return
      bottom.current = list.current.scrollHeight - list.current.scrollTop - list.current.clientHeight < 72
      setNearBottom(bottom.current)
    }}>
      {!messages.length && <div className="empty-chat"><Postmark name={settings.name} /><h1>{text.emptyChat}</h1>
        <p>{paused ? text.emptyPaused : interpolate(text.emptyCopy, { name: settings.name })}</p>
      </div>}
      {!!messages.length && <div className="transcript" role="log" aria-label={text.messages} aria-relevant="additions">
        {messages.map((message, index) => <MessageBubble key={message.id} message={message}
          day={index === 0 || dayKey(message.ts) !== dayKey(messages[index - 1].ts)}
          receipt={message.id === lastUser} retry={message.id === retryMessageId} name={settings.name} language={settings.language} />)}
      </div>}
      {typing && <div className="typing-lane"><div className="typing" aria-label={interpolate(text.userTyping, { name: settings.name })} role="status"><i /><i /><i /></div></div>}
    </div>
    {!nearBottom && <button className="jump secondary" title={text.jump} aria-label={text.jump} onClick={() => {
      if (list.current) list.current.scrollTop = list.current.scrollHeight
    }}><ArrowDown size={17} /></button>}
    <Composer name={settings.name} paused={paused} connected={snapshot.connected} afterSend={() => { bottom.current = true; setNearBottom(true) }} />
  </main>
}

function MessageBubble({ message, day, receipt, retry, name, language }: { message: Message; day: boolean; receipt: boolean; retry: boolean; name: string; language: Language }) {
  const text = useText()
  return <>{day && <div className="day-divider"><time dateTime={new Date(message.ts).toISOString()}>{dayKey(message.ts) === dayKey(Date.now()) ? text.today : formatDay(message.ts, language)}</time></div>}
    <div className={`message-row ${message.role}`}>
      <div className="bubble"><span className="sr-only">{message.role === 'user' ? text.yourName : name}: </span>{message.text}</div>
      <div className="message-meta"><time dateTime={new Date(message.ts).toISOString()}>{formatTime(message.ts, language)}</time>
        {receipt && <span>{message.readAt ? text.seen : text.delivered}</span>}
        {retry && <button className="text-button" onClick={() => void action(window.autochat.retry)}><RotateCcw size={12} /> {text.retry}</button>}
      </div>
    </div></>
}

function Composer({ name, paused, connected, afterSend }: { name: string; paused: boolean; connected: boolean; afterSend(): void }) {
  const text = useText()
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
    const message = draft.trim()
    if (busy || !message || !connected) return
    setBusy(true)
    afterSend()
    if (await action(() => window.autochat.send(message)) && useChat.getState().draft === draft) setDraft('')
    setBusy(false)
    box.current?.focus()
  }
  return <div className="composer-wrap">
    {paused && <div className="composer-note">{text.pausedDraft}</div>}
    <form ref={form} className="composer" onSubmit={event => void send(event)}>
      <textarea ref={box} value={draft} maxLength={MAX_MESSAGE} rows={1} aria-label={interpolate(text.messagePlaceholder, { name })} placeholder={interpolate(text.messagePlaceholder, { name })}
        onChange={event => setDraft(event.target.value)} onKeyDown={event => {
          if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); form.current?.requestSubmit() }
        }} />
      <button className="send-button" type="submit" aria-label={text.send} title={text.send} disabled={!draft.trim() || busy || !connected}><ArrowUp size={20} /></button>
    </form>
    <div className="composer-hint">{text.enterHint}</div>
  </div>
}
