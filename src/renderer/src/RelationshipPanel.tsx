import { useState } from 'react'
import { Bookmark, RotateCcw, Trash2 } from 'lucide-react'
import type { Gender, MemoryItem, Message, Phase, RelationEvent, Snapshot } from '../../shared/types'
import { action } from './store'
import { Confirm, formatDay, Postmark } from './ui'

const phases: Record<Phase, Record<Gender, string>> = {
  warm: { ella: 'Cercana', él: 'Cercano', elle: 'Cercane' }, cool: { ella: 'Fría', él: 'Frío', elle: 'Fríe' },
  distant: { ella: 'Dolida', él: 'Dolido', elle: 'Dolide' }, blocked: { ella: 'Bloqueada', él: 'Bloqueado', elle: 'Bloqueade' },
}
const descriptions: Record<Phase, string> = {
  warm: 'La conversación está abierta. Puede escribirte por su cuenta.',
  cool: 'Toma algo de distancia y puede tardar más en escribir.',
  distant: 'Escribe menos y prefiere mensajes breves.' ,
  blocked: 'No inicia conversaciones. Puedes reparar la relación o reiniciarla desde aquí.',
}
const events: Record<RelationEvent['kind'], string> = {
  seen_unanswered: 'Un mensaje quedó en visto', hostile: 'Hubo un intercambio hostil',
  blocked: 'La conversación quedó en bloqueo', repaired: 'La relación se reparó', withdrawal: 'Eligió no responder en ese momento',
}

export function RelationshipPanel({ snapshot }: { snapshot: Snapshot }) {
  const { relationship, settings } = snapshot
  const [reset, setReset] = useState(false)
  const memory = [...relationship.memory.facts.map(item => ({ ...item, label: 'Dato' })), ...relationship.memory.episodes.map(item => ({ ...item, label: 'Episodio' }))]
    .sort((left, right) => right.ts - left.ts)
  const messages = new Map(snapshot.messages.map(message => [message.id, message]))
  return <main className="panel scroll-pane">
    <h1>Relación</h1>
    <div className="relationship-state"><Postmark name={settings.name} /><div><h2>{phases[relationship.phase][settings.gender]}</h2><p>{descriptions[relationship.phase]}</p></div></div>
    {relationship.block.reason && <p className="notice">Motivo: {relationship.block.reason}.</p>}
    <section><h2>Hilos abiertos</h2><p>Temas que podrían retomarse otro día. Ciérralos si ya no vienen al caso.</p>
      {!relationship.threads.length ? <p>No hay hilos abiertos.</p> : <ul className="ruled-list">
        {relationship.threads.map(thread => <li key={thread.id}><div>{thread.summary}<small>Desde el {formatDay(thread.createdAt)}</small></div>
          <button type="button" className="text-button" onClick={() => void action(() => window.autochat.closeThread(thread.id), 'Hilo cerrado.')}>Cerrar hilo</button></li>)}
      </ul>}
    </section>
    <section><h2>Lo que recuerda</h2><p>Edita o borra un recuerdo, o marca un tema para que no se vuelva a sacar.</p>
      {!memory.length ? <div className="section-empty"><Bookmark size={17} /> Todavía no hay recuerdos guardados.</div> :
        <ul className="ruled-list">{memory.map(item => <MemoryEntry key={item.id} item={item} source={messages.get(item.sourceMessageId)} />)}</ul>}
    </section>
    {!!relationship.blockedTopics.length && <section><h2>Temas que no sacar</h2><p>AutoChat omite la frase indicada y sus mensajes de origen al preparar futuras consultas.</p>
      <ul className="ruled-list">{relationship.blockedTopics.map(topic => <li key={topic.id}><span>{topic.text}</span>
        <button className="text-button" onClick={() => void action(() => window.autochat.unblockTopic(topic.id), 'Tema permitido de nuevo.')}>Permitir tema</button></li>)}</ul>
    </section>}
    <section><h2>Últimos cambios</h2>
      {!relationship.events.length ? <p>Todavía no hay cambios que mostrar.</p> : <ul className="ruled-list">
        {relationship.events.slice(-10).reverse().map((entry, index) => <li key={`${entry.ts}-${entry.kind}-${index}`}><div>{events[entry.kind]}<small>{formatDay(entry.ts)}</small></div></li>)}
      </ul>}
    </section>
    {!!relationship.grievances.length && <section><h2>Conversaciones difíciles</h2><ul className="ruled-list">
      {relationship.grievances.slice().reverse().map(entry => <li key={entry.id}><div>{entry.summary}<small>{entry.resolved ? 'Resuelto' : 'Pendiente'} · {formatDay(entry.ts)}</small></div>
        <button className="icon-button small" title="Borrar recuerdo" aria-label="Borrar recuerdo difícil" onClick={() => void action(() => window.autochat.forget(entry.id))}><Trash2 size={15} /></button></li>)}
    </ul></section>}
    <button className="secondary" onClick={() => setReset(true)}><RotateCcw size={16} /> Reiniciar relación</button>
    {reset && <Confirm title="¿Reiniciar la relación?" label="Reiniciar" cancel={() => setReset(false)} confirm={() => {
      setReset(false); void action(window.autochat.reset, 'Relación reiniciada.')
    }}>Se borran los recuerdos, los hilos, los temas marcados, el bloqueo y los cambios de la relación. El historial del chat se conserva.</Confirm>}
  </main>
}

function MemoryEntry({ item, source }: { item: MemoryItem & { label: string }; source?: Message }) {
  const [mode, setMode] = useState<'edit' | 'block' | null>(null)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const confidence = item.confidence === null ? '' : ` · Confianza estimada: ${Math.round(item.confidence * 100)} %`
  return <li className="memory-entry">
    <div><small>{item.label} · {formatDay(item.ts)}{confidence}{item.status === 'blocked' ? ' · No sacar' : ''}</small><div>{item.text}</div></div>
    <details><summary>Mensaje de origen</summary>{source ? <blockquote>{source.text}</blockquote> : <p>No está disponible en el historial.</p>}</details>
    {mode ? <form onSubmit={async event => {
      event.preventDefault()
      if (busy) return
      setBusy(true)
      const save = mode === 'edit' ? window.autochat.editMemory : window.autochat.blockTopic
      if (await action(() => save(item.id, text), mode === 'edit' ? 'Recuerdo actualizado.' : 'Tema marcado para no sacar.')) setMode(null)
      setBusy(false)
    }}>
      <label className="field">{mode === 'edit' ? 'Editar recuerdo' : 'Palabra o frase del tema'}
        <textarea rows={2} maxLength={260} required disabled={busy} value={text} onChange={event => setText(event.target.value)} /></label>
      <div className="button-row"><button className="secondary compact" disabled={busy}>{mode === 'edit' ? 'Guardar recuerdo' : 'No sacar'}</button>
        <button type="button" className="text-button" disabled={busy} onClick={() => setMode(null)}>Cancelar</button></div>
    </form> : <div className="button-row">
      <button type="button" className="text-button" onClick={() => { setText(item.text); setMode('edit') }}>Editar</button>
      {item.status === 'active' && <button type="button" className="text-button" onClick={() => { setText(''); setMode('block') }}>No sacar</button>}
      <button type="button" className="icon-button small" aria-label={`Borrar recuerdo: ${item.text}`} title="Borrar recuerdo"
        onClick={() => void action(() => window.autochat.forget(item.id), 'Recuerdo borrado.') }><Trash2 size={15} /></button>
    </div>}
  </li>
}
