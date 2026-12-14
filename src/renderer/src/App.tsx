import { useEffect } from 'react'
import { BookOpen, MessagesSquare, Pause, Play, Settings2, X } from 'lucide-react'
import { ChatView } from './ChatView'
import type { Snapshot } from '../../shared/types'
import { strings, useText } from './i18n'
import { Onboarding } from './Onboarding'
import { RelationshipPanel } from './RelationshipPanel'
import { SettingsView } from './SettingsView'
import { action, useChat } from './store'
import { monogram } from './ui'

type StatusText = typeof strings.en

export function presenceStatus(text: StatusText, state: Pick<Snapshot, 'paused' | 'connected' | 'offline' | 'interrupted'>, typing: boolean, view: string): string {
  return state.paused ? text.paused
    : !state.connected ? text.notConnected
    : state.offline ? (state.interrupted ? text[state.interrupted] : text.offline)
    : typing && view === 'chat' ? text.typing : text.aiPersona
}

const navigation = [
  { id: 'chat', icon: MessagesSquare }, { id: 'relationship', icon: BookOpen }, { id: 'settings', icon: Settings2 },
] as const

export function App() {
  const { snapshot, view, setView, error, setError, alert, setAlert } = useChat()
  const text = useText()
  const language = snapshot?.settings.language ?? 'en'
  const onboarded = snapshot?.settings.onboarded
  useEffect(() => {
    const { setSnapshot, setView, setError } = useChat.getState()
    let receivedUpdate = false
    const unsubscribe = window.autochat.subscribe(value => { receivedUpdate = true; setSnapshot(value) })
    const onOpen = window.autochat.onOpenChat(() => setView('chat'))
    void window.autochat.get().then(value => { if (!receivedUpdate) setSnapshot(value) }).catch(() => setError(strings.en.storageError))
    return () => { unsubscribe(); onOpen() }
  }, [])
  useEffect(() => { document.documentElement.lang = language }, [language])
  useEffect(() => {
    const update = () => { void window.autochat.seen(Boolean(onboarded && view === 'chat' && !document.hidden)).catch(() => {}) }
    if (!onboarded) setView('chat')
    update()
    document.addEventListener('visibilitychange', update)
    return () => document.removeEventListener('visibilitychange', update)
  }, [onboarded, setView, view])

  if (!snapshot) return <div className="loading"><strong className="wordmark">AutoChat</strong><span role="status">{error || text.openingChat}</span></div>
  const { settings, paused, offline, interrupted, typing, connected } = snapshot
  const status = presenceStatus(text, { paused, connected, offline, interrupted }, typing, view)
  return <div className={onboarded ? 'app-shell desktop-shell' : 'app-shell'}>
    {!onboarded ? <Onboarding settings={settings} /> : <>
      <aside className="sidebar">
        <div className="sidebar-brand"><span className="brand-mark" aria-hidden="true"><MessagesSquare size={16} /></span><strong className="wordmark">AutoChat</strong></div>
        <nav aria-label={text.workspace}>
          {navigation.map(({ id, icon: Icon }) => <button key={id} className="nav-button" aria-current={view === id ? 'page' : undefined} onClick={() => setView(id)}>
            <Icon size={18} aria-hidden="true" />{text[id]}</button>)}
        </nav>
        <button className="nav-button sidebar-pause" aria-label={paused ? text.resume : text.pause} title={paused ? text.resume : text.pause}
          onClick={() => void action(() => window.autochat.pause(!paused))}>{paused ? <Play size={17} /> : <Pause size={17} />}<span>{paused ? text.resume : text.pause}</span></button>
      </aside>
      <div className="desktop-workspace">
        <header className="topbar">
          <div className="identity"><div className="avatar" aria-hidden="true">{monogram(settings.name)}</div>
            <div className="identity-text"><div className="person-name">{settings.name}</div><div className={`presence ${offline || !connected ? 'offline' : ''}`} role="status">{status}</div></div>
          </div>
          <div className="workspace-location">{text[view]}</div>
        </header>
        {paused && view === 'chat' && <div className="pause-banner"><span>{text.pauseBanner}</span><button className="text-button" onClick={() => void action(() => window.autochat.pause(false))}>{text.resume}</button></div>}
        {!connected && view === 'chat' && <div className="connection-banner"><div><strong>{text.connectTitle}</strong><p>{text.connectHint}</p></div>
          <button className="secondary compact" onClick={() => setView('settings')}>{text.openSettings}</button></div>}
        {view === 'chat' ? <ChatView snapshot={snapshot} /> : view === 'settings' ? <SettingsView snapshot={snapshot} /> : <RelationshipPanel snapshot={snapshot} />}
      </div>
    </>}
    {(error || alert) && <div className={`toast ${error ? 'error' : ''}`} role={error ? 'alert' : 'status'}><span>{error || alert}</span>
      <button className="icon-button small" aria-label={text.closeNotice} onClick={() => { setError(''); setAlert('') }}><X size={17} /></button></div>}
  </div>
}
