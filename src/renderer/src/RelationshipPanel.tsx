import { useState } from 'react'
import { Bookmark, RotateCcw, Trash2 } from 'lucide-react'
import type { Language, MemoryItem, Message, Snapshot } from '../../shared/types'
import { interpolate, useText } from './i18n'
import { action } from './store'
import { Confirm, formatDay, Postmark } from './ui'

export function RelationshipPanel({ snapshot }: { snapshot: Snapshot }) {
  const { relationship, settings } = snapshot
  const [reset, setReset] = useState(false)
  const text = useText()
  const phases = { warm: [text.closeTone, text.closeCopy], cool: [text.coolTone, text.coolCopy],
    distant: [text.distantTone, text.distantCopy], blocked: [text.blockedTone, text.blockedCopy] }
  const events = { seen_unanswered: text.seenEvent, hostile: text.hostileEvent,
    blocked: text.blockedEvent, repaired: text.repairEvent, withdrawal: text.withdrawalEvent }
  const reason = relationship.block.reason
  const reasonLabel = reason === 'repeated_hostility' || reason === 'Hostilidad repetida' ? text.repeatedHostility
    : reason === 'Varios mensajes vistos sin respuesta' ? text.legacySilence : reason
  const grievances = { direct_hostility: text.directHostility, perceived_hostility: text.perceivedHostility,
    'Un intercambio hostil': text.directHostility, 'Un intercambio que sonó hostil': text.perceivedHostility }
  const memory = [...relationship.memory.facts.map(item => ({ ...item, label: text.fact })), ...relationship.memory.episodes.map(item => ({ ...item, label: text.episode }))]
    .sort((left, right) => right.ts - left.ts)
  const messages = new Map(snapshot.messages.map(message => [message.id, message]))
  const day = (timestamp: number) => formatDay(timestamp, settings.language)
  return <main className="panel relationship-panel scroll-pane">
    <h1>{text.relationship}</h1>
    <div className="relationship-state"><Postmark name={settings.name} /><div><h2>{phases[relationship.phase][0]}</h2><p>{phases[relationship.phase][1]}</p></div></div>
    {reasonLabel && <p className="notice">{interpolate(text.reason, { reason: reasonLabel })}</p>}
    <section><h2>{text.openThreads}</h2><p>{text.threadsCopy}</p>
      {!relationship.threads.length ? <p>{text.noThreads}</p> : <ul className="ruled-list">
        {relationship.threads.map(thread => <li key={thread.id}><div>{thread.summary}<small>{interpolate(text.opened, { date: day(thread.createdAt) })}</small></div>
          <button type="button" className="text-button" onClick={() => void action(() => window.autochat.closeThread(thread.id), text.threadClosed)}>{text.closeThread}</button></li>)}
      </ul>}
    </section>
    <section><h2>{text.memories}</h2><p>{text.memoriesCopy}</p>
      {!memory.length ? <div className="section-empty"><Bookmark size={17} /> {text.noMemories}</div> :
        <ul className="ruled-list">{memory.map(item => <MemoryEntry key={item.id} item={item} source={messages.get(item.sourceMessageId)} language={settings.language} />)}</ul>}
    </section>
    {!!relationship.blockedTopics.length && <section><h2>{text.blockedTopics}</h2><p>{text.blockedTopicsCopy}</p>
      <ul className="ruled-list">{relationship.blockedTopics.map(topic => <li key={topic.id}><span>{topic.text}</span>
        <button className="text-button" onClick={() => void action(() => window.autochat.unblockTopic(topic.id), text.topicAllowed)}>{text.allowTopic}</button></li>)}</ul>
    </section>}
    <section><h2>{text.recentChanges}</h2>
      {!relationship.events.length ? <p>{text.noChanges}</p> : <ul className="ruled-list">
        {relationship.events.slice(-10).reverse().map((entry, index) => <li key={`${entry.ts}-${entry.kind}-${index}`}><div>{events[entry.kind]}<small>{day(entry.ts)}</small></div></li>)}
      </ul>}
    </section>
    {!!relationship.grievances.length && <section><h2>{text.difficult}</h2><ul className="ruled-list">
      {relationship.grievances.slice().reverse().map(entry => <li key={entry.id}><div>{grievances[entry.summary as keyof typeof grievances] ?? entry.summary}<small>{entry.resolved ? text.resolved : text.pending} · {day(entry.ts)}</small></div>
        <button className="icon-button small" title={text.deleteMemory} aria-label={text.deleteMemory} onClick={() => void action(() => window.autochat.forget(entry.id))}><Trash2 size={15} /></button></li>)}
    </ul></section>}
    <button className="secondary" onClick={() => setReset(true)}><RotateCcw size={16} /> {text.reset}</button>
    {reset && <Confirm title={text.resetTitle} label={text.resetButton} cancel={() => setReset(false)} confirm={() => {
      setReset(false); void action(window.autochat.reset, text.resetDone)
    }}>{text.resetCopy}</Confirm>}
  </main>
}

function MemoryEntry({ item, source, language }: { item: MemoryItem & { label: string }; source?: Message; language: Language }) {
  const [mode, setMode] = useState<'edit' | 'block' | null>(null)
  const [value, setValue] = useState('')
  const [busy, setBusy] = useState(false)
  const text = useText()
  const confidence = item.confidence === null ? '' : interpolate(text.confidence, { percent: new Intl.NumberFormat(language, { style: 'percent' }).format(item.confidence) })
  const status = item.status === 'blocked' ? text.doNotBringUp : ''
  return <li className="memory-entry">
    <div><small>{[item.label, formatDay(item.ts, language), confidence, status].filter(Boolean).join(' · ')}</small><div>{item.text}</div></div>
    <details><summary>{text.sourceMessage}</summary>{source ? <blockquote>{source.text}</blockquote> : <p>{text.notAvailable}</p>}</details>
    {mode ? <form onSubmit={async event => {
      event.preventDefault()
      if (busy) return
      setBusy(true)
      const save = mode === 'edit' ? window.autochat.editMemory : window.autochat.blockTopic
      if (await action(() => save(item.id, value), mode === 'edit' ? text.memorySaved : text.topicBlocked)) setMode(null)
      setBusy(false)
    }}>
      <label className="field">{mode === 'edit' ? text.editMemory : text.topicPhrase}
        <textarea rows={2} maxLength={260} required disabled={busy} value={value} onChange={event => setValue(event.target.value)} /></label>
      <div className="button-row"><button className="secondary compact" disabled={busy}>{mode === 'edit' ? text.saveMemory : text.doNotBringUp}</button>
        <button type="button" className="text-button" disabled={busy} onClick={() => setMode(null)}>{text.cancel}</button></div>
    </form> : <div className="button-row">
      <button type="button" className="text-button" onClick={() => { setValue(item.text); setMode('edit') }}>{text.edit}</button>
      {item.status === 'active' && <button type="button" className="text-button" onClick={() => { setValue(''); setMode('block') }}>{text.doNotBringUp}</button>}
      <button type="button" className="icon-button small" aria-label={interpolate(text.deleteNamedMemory, { text: item.text })} title={text.deleteMemory}
        onClick={() => void action(() => window.autochat.forget(item.id), text.memoryDeleted)}><Trash2 size={15} /></button>
    </div>}
  </li>
}
