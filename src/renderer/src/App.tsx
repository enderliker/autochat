import { useEffect } from 'react'
import { ArrowLeft, BookOpen, Settings2, X } from 'lucide-react'
import { ChatView } from './ChatView'
import { Onboarding } from './Onboarding'
import { RelationshipPanel } from './RelationshipPanel'
import { SettingsView } from './SettingsView'
import { action, useChat } from './store'
import { monogram } from './ui'

export function App() {
  const { snapshot, view, setView, error, setError, alert, setAlert } = useChat()
  useEffect(() => {
    const { setSnapshot, setView, setError } = useChat.getState()
    let receivedUpdate = false
    const unsubscribe = window.autochat.subscribe(value => { receivedUpdate = true; setSnapshot(value) })
    const onOpen = window.autochat.onOpenChat(() => setView('chat'))
    void window.autochat.get().then(value => { if (!receivedUpdate) setSnapshot(value) }).catch(() => setError('No se pudo abrir el almacenamiento local.'))
    return () => { unsubscribe(); onOpen() }
  }, [])
  const onboarded = snapshot?.settings.onboarded
  useEffect(() => {
    const update = () => { void window.autochat.seen(Boolean(onboarded && view === 'chat' && !document.hidden)).catch(() => {}) }
    if (!onboarded) setView('chat')
    update()
    document.addEventListener('visibilitychange', update)
    return () => document.removeEventListener('visibilitychange', update)
  }, [onboarded, setView, view])

  if (!snapshot) return <div className="loading"><strong className="wordmark">AutoChat</strong><span role="status">{error || 'Abriendo el chat…'}</span></div>
  const { settings, paused, offline, typing } = snapshot
  const status = paused ? 'En pausa' : offline ? 'Sin conexión' : typing ? 'escribiendo…' : ''
  return <div className="app-shell">
    {!onboarded ? <Onboarding settings={settings} /> : <>
      <header className="topbar">
        <div className="identity">
          {view !== 'chat' && <button className="icon-button back" aria-label="Volver al chat" title="Volver al chat" onClick={() => setView('chat')}><ArrowLeft size={19} /></button>}
          <div className="avatar" aria-hidden="true">{monogram(settings.name)}</div>
          <div className="identity-text"><div className="person-name">{settings.name}</div><div className={`presence ${offline ? 'offline' : ''}`} role="status">{status || 'AutoChat'}</div></div>
        </div>
        <nav aria-label="Vistas">
          <button className="icon-button" aria-current={view === 'relationship' ? 'page' : undefined} aria-label="Relación" title="Relación" onClick={() => setView(view === 'relationship' ? 'chat' : 'relationship')}><BookOpen size={19} /></button>
          <button className="icon-button" aria-current={view === 'settings' ? 'page' : undefined} aria-label="Ajustes" title="Ajustes" onClick={() => setView(view === 'settings' ? 'chat' : 'settings')}><Settings2 size={20} /></button>
        </nav>
      </header>
      {paused && view === 'chat' && <div className="pause-banner"><span>Conversación en pausa</span><button className="text-button" onClick={() => void action(() => window.autochat.pause(false))}>Reanudar</button></div>}
      {view === 'chat' ? <ChatView snapshot={snapshot} /> : view === 'settings' ? <SettingsView snapshot={snapshot} /> : <RelationshipPanel snapshot={snapshot} />}
    </>}
    {(error || alert) && <div className={`toast ${error ? 'error' : ''}`} role={error ? 'alert' : 'status'}><span>{error || alert}</span>
      <button className="icon-button small" aria-label="Cerrar aviso" onClick={() => { setError(''); setAlert('') }}><X size={17} /></button></div>}
  </div>
}
