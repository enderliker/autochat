import { appendFileSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { DAY, HOUR, MINUTE, PROVIDERS, type Message } from '../src/shared/types'
import { chatLanguage, readingDelay, typingDelay } from '../src/main/humanize'
import { buildPrompt } from '../src/main/prompts'
import { contextMemory, remember } from '../src/main/memory'
import { parseDraft } from '../src/main/parser'
import { applyAssessment, applyUser, decay, newRelationship, phase, repair } from '../src/main/relationship'
import { afterWake, initiativeNotBefore, nextImpulse, randomFrom } from '../src/main/scheduler'
import { evaluateSeen, nudgeDelivered, trackSeen } from '../src/main/seen'
import { defaults, newState, Store } from '../src/main/store'
import { recordThreads, maintainThreads, type PendingThread } from '../src/main/threads'

const origin = new Date(2026, 7, 1).valueOf()

describe('ritmo y suspensión', () => {
  it('muestrea minutos irregulares con una tasa media dentro del ritmo pedido', () => {
    const random = randomFrom({ seed: 420 })
    let time = origin
    const intervals: number[] = []
    const minutes = new Set<number>()
    for (let index = 0; index < 1000; index++) {
      const next = nextImpulse(time, 5, 0.5, 0.5, 0, random)
      intervals.push(next - time)
      minutes.add(new Date(next).getMinutes())
      time = next
    }
    const daily = intervals.length * DAY / (time - origin)
    expect(daily).toBeGreaterThan(4)
    expect(daily).toBeLessThan(6)
    expect(Math.min(...intervals)).toBeGreaterThanOrEqual(8 * MINUTE)
    expect(Math.max(...intervals)).toBeLessThanOrEqual(43 * HOUR)
    expect(minutes.size).toBeGreaterThan(50)
  })

  it('descarta horarios viejos, evita ráfagas al volver y limita no vistos', () => {
    const relation = newRelationship()
    expect(afterWake(origin - 3 * DAY, origin, () => 0.5)).toBeNull()
    expect(afterWake(origin - HOUR, origin, () => 0.5)).toBeGreaterThan(origin)
    expect(initiativeNotBefore(origin, 3, false, relation)).toBe(origin + DAY)
    expect(initiativeNotBefore(origin, 0, true, relation)).toBe(origin + DAY)
    relation.block.active = true
    expect(initiativeNotBefore(origin, 0, false, relation)).toBe(Infinity)
  })
})

describe('relación y visto', () => {
  it('enfría, bloquea por hostilidad repetida, decae y acepta reparación', () => {
    const relation = newRelationship()
    for (let index = 0; index < 6; index++) applyUser(relation, 'idiota', 'realistic', origin + index)
    expect(phase(relation)).toBe('blocked')
    expect(relation.grievances).toHaveLength(6)
    const before = relation.hurt
    decay(relation, DAY)
    expect(relation.hurt).toBeCloseTo(before * 0.98)
    repair(relation, origin + DAY)
    expect(phase(relation)).not.toBe('blocked')
    expect(relation.grievances.every(grievance => grievance.resolved)).toBe(true)
  })

  it('records a missed reply without treating silence as hurt or allowing a second nudge', () => {
    const relation = newRelationship()
    const message: Message = { id: 'one', exchangeId: 'initiative:one', kind: 'initiative', role: 'assistant', text: 'hola', ts: origin, readAt: origin }
    trackSeen(relation, [message], origin, () => 0.5)
    const entry = relation.seenUnanswered[0]
    expect(entry.dueAt).toBe(origin + 12 * HOUR)
    expect(evaluateSeen(relation, entry, entry.dueAt!, () => 0.1)).toBe(true)
    expect(relation.hurt).toBe(0)
    nudgeDelivered(entry)
    expect(entry.dueAt).toBeNull()
    expect(evaluateSeen(relation, entry, origin + DAY, () => 0)).toBe(false)
    expect(relation.events).toHaveLength(1)
  })

  it('no genera enfado en modo sin enfado', () => {
    const relation = newRelationship()
    for (let index = 0; index < 10; index++) applyUser(relation, 'idiota', 'off', origin + index)
    expect(phase(relation)).toBe('warm')
    expect(relation.grievances).toEqual([])
  })

  it('does not let a hostile inference change the tone of a brief acknowledgment', () => {
    const relation = newRelationship()
    for (let index = 0; index < 12; index++) {
      applyUser(relation, 'ok', 'realistic', origin + index)
      applyAssessment(relation, 'ok', 'realistic', origin + index, 'hostile', { hurt: 0.15, trust: -0.1 })
    }
    expect(relation).toEqual(newRelationship())
  })
})

describe('conversation pacing and language', () => {
  it('uses text length to vary simulated delays without long artificial waits', () => {
    expect(readingDelay('Hey', () => 0.5)).toBeLessThan(readingDelay('Longer text '.repeat(25), () => 0.5))
    expect(typingDelay('Hey', 'warm', () => 0.5)).toBeLessThan(typingDelay('Longer text '.repeat(25), 'warm', () => 0.5))
    expect(typingDelay('Longer text '.repeat(100), 'warm', () => 0.5)).toBeLessThanOrEqual(18_000)
  })

  it('defaults to English and uses Spanish when selected or when replying to Spanish', () => {
    expect(buildPrompt('opening', defaults, newState(), [], origin).system).toContain('use English')
    expect(buildPrompt('opening', { ...defaults, language: 'es' }, newState(), [], origin).system).toContain('use Spanish')
    expect(chatLanguage('¡Hola!', 'en')).toBe('es')
    expect(chatLanguage('Mañana quiero hablar contigo, pero estoy ocupada.', 'en')).toBe('es')
    expect(chatLanguage('I need a little more time, but I can do it today.', 'es')).toBe('en')
    expect(chatLanguage('Thanks!', 'es')).toBe('en')
    expect(buildPrompt('reply', { ...defaults, replyStyle: 'concise' }, newState(), [], origin).system).toContain('Prefer a short, direct answer')
    expect(buildPrompt('reply', { ...defaults, replyStyle: 'expressive' }, newState(), [], origin).system).toContain('Allow a little more color and context')
  })
})

describe('salida y memoria', () => {
  it('acepta JSON envuelto, respeta el veto y acota deltas', () => {
    const draft = parseDraft('```json\n{"send":false,"messages":["algo { raro", "hola"],"relationship_delta":{"hurt":6,"trust":-5},"memory_add":["Tiene un examen de música"]}\n```')
    expect(draft).toMatchObject({ send: false, messages: ['algo { raro', 'hola'], delta: { hurt: 0.15, trust: -0.1 } })
    expect(parseDraft('jaja, qué bien').messages).toEqual(['jaja, qué bien'])
    expect(parseDraft('{"messages": [').send).toBe(false)
  })

  it('no persiste rutas, HTML ni líneas abiertamente hostiles o culpabilizadoras', () => {
    expect(parseDraft('{"messages":["<b>hola</b> /home/user/file","si me quisieras me escribirías","idiota"]}').messages).toEqual(['hola'])
  })

  it('recupera hechos pertinentes sin duplicarlos', () => {
    const memory = { facts: [], episodes: [] }
    const draft = parseDraft('{"messages":["qué bien"],"memory_add":["Tiene un examen de piano"],"episode":"Habló del examen"}')
    const source: Message = { role: 'user', kind: 'user', ts: origin, text: 'Tengo un examen de piano', id: 'one' }
    remember(memory, draft, [source], origin)
    remember(memory, draft, [{ ...source, id: 'two' }], origin + DAY)
    const messages: Message[] = [{ role: 'user', kind: 'user', ts: origin + 10 * DAY, text: 'piano', id: 'three' }]
    expect(contextMemory(memory, messages, origin + 10 * DAY)).toEqual({ facts: ['Tiene un examen de piano'], episodes: ['Habló del examen'] })
  })

  it('mantiene procedencia y confianza y rechaza una fuente inventada', () => {
    const state = newState()
    const source: Message = { role: 'user', kind: 'user', ts: origin, text: 'Toco piano', id: 'one' }
    const draft = parseDraft(JSON.stringify({ memory_add: [
      { text: 'Toca piano', sourceMessageId: 'one', confidence: 0.93 },
      { text: 'Toca guitarra', sourceMessageId: 'inventado', confidence: 1 },
    ] }))
    remember(state.memory, draft, [source], origin)
    expect(state.memory.facts).toEqual([expect.objectContaining({ text: 'Toca piano', sourceMessageId: 'one', ts: origin, confidence: 0.93, status: 'active' })])
  })
})

describe('hilos pendientes', () => {
  it('solo admite citas de fuentes del turno, limita los abiertos y descarta a los 21 días', () => {
    const threads: PendingThread[] = []
    const sources: Message[] = ['piano', 'cita', 'viaje', 'carrera', 'cena', 'visita'].map(text => ({ role: 'user', kind: 'user', ts: origin, text, id: text }))
    const proposal = (sourceMessageId: string, evidence = sourceMessageId) => ({ summary: `¿Qué tal ${evidence}?`, sourceMessageId, evidence })
    const draft = parseDraft(JSON.stringify({ open_threads: [proposal('viejo', 'ensayo'), proposal('piano', 'inventado'), ...sources.slice(0, 3).map(source => proposal(source.id))] }))
    recordThreads(threads, draft, sources, [], origin, () => 0)
    expect(threads).toHaveLength(3)
    expect(threads[0]).toMatchObject({ sourceMessageId: 'piano', createdAt: origin, dueAt: origin + DAY, status: 'open' })
    recordThreads(threads, parseDraft(JSON.stringify({ open_threads: sources.map(source => proposal(source.id)).slice(2) })), sources, [], origin, () => 0.999)
    expect(threads).toHaveLength(5)
    expect(threads.at(-1)?.dueAt).toBeLessThan(origin + 5 * DAY)
    maintainThreads(threads, [], origin + 21 * DAY - 1)
    expect(threads.every(thread => thread.status === 'open')).toBe(true)
    maintainThreads(threads, [], origin + 21 * DAY)
    expect(threads.every(thread => thread.status === 'dropped' && thread.dueAt === undefined)).toBe(true)
  })
})

describe('almacenamiento', () => {
  it('recarga historial, recibos, estado y clave privada; tolera un último registro interrumpido', () => {
    const directory = mkdtempSync(join(tmpdir(), 'autochat-test-'))
    try {
      const store = new Store(directory)
      store.saveSettings({ ...store.settings, language: 'es', credentials: { anthropic: { baseUrl: PROVIDERS.anthropic.baseUrl, mode: 'encrypted', data: 'not-a-real-key' } } })
      const message: Message = { id: 'one', role: 'user', kind: 'user', text: 'hola', ts: origin }
      store.append(message)
      store.markRead(['one'], origin + 1000)
      store.state.nextImpulseAt = origin + HOUR
      store.saveState()
      const journal = join(directory, 'messages.jsonl')
      appendFileSync(journal, '{"partial":')
      const reopened = new Store(directory)
      expect(reopened.messages).toEqual([{ ...message, readAt: origin + 1000 }])
      expect(reopened.settings.language).toBe('es')
      expect(reopened.settings.credentials.anthropic?.data).toBe('not-a-real-key')
      expect(reopened.state.nextImpulseAt).toBe(origin + HOUR)
      expect(readFileSync(journal, 'utf8')).not.toContain('partial')
      if (process.platform !== 'win32') {
        expect(statSync(join(directory, 'settings.json')).mode & 0o777).toBe(0o600)
        expect(statSync(join(directory, 'state.json')).mode & 0o777).toBe(0o600)
        expect(statSync(journal).mode & 0o777).toBe(0o600)
      }
    } finally { rmSync(directory, { recursive: true, force: true }) }
  })

  it('preserves valid journal entries and privacy controls while recovering an incomplete state', () => {
    const directory = mkdtempSync(join(tmpdir(), 'autochat-recovery-'))
    try {
      const first: Message = { id: 'one', role: 'user', kind: 'user', text: 'first', ts: origin }
      const last: Message = { id: 'two', role: 'assistant', kind: 'reply', text: 'last', ts: origin + 1 }
      const journal = join(directory, 'messages.jsonl')
      writeFileSync(journal, `${JSON.stringify(first)}\nnot-json\n${JSON.stringify(last)}\n`)
      const state = newState()
      state.contactOnHold = true
      state.greetingPending = false
      state.relationship.trust = 8
      state.engagement = -3
      const blockedTopic = { id: 'topic', text: 'piano', sourceMessageIds: ['one'] }
      state.blockedTopics = [blockedTopic, { id: 'bad-topic', text: null as unknown as string, sourceMessageIds: [] }]
      const { pendingIds: _missing, ...incomplete } = state
      writeFileSync(join(directory, 'state.json'), JSON.stringify(incomplete))
      const recovered = new Store(directory)
      expect(recovered.recoveredData).toBe(true)
      expect(recovered.messages.map(message => message.id)).toEqual(['one', 'two'])
      expect(recovered.state.relationship.block.active).toBe(false)
      expect(recovered.state.blockedTopics).toEqual([blockedTopic])
      expect(recovered.state.contactOnHold).toBe(true)
      expect(recovered.state.greetingPending).toBe(false)
      expect(recovered.state.relationship.trust).toBe(1)
      expect(recovered.state.engagement).toBe(0)
      expect(recovered.state.pendingIds).toEqual(['one'])
      expect(readFileSync(journal, 'utf8')).toContain('"two"')
      const backups = readdirSync(directory).filter(file => file.includes('.corrupt-'))
      expect(backups).toHaveLength(2)
      expect(backups.some(file => file.startsWith('state.json'))).toBe(true)
      expect(backups.some(file => file.startsWith('messages.jsonl'))).toBe(true)
      recovered.clear()
      expect(recovered.recoveredData).toBe(false)
      expect(readdirSync(directory).some(file => file.includes('.corrupt-'))).toBe(false)
      expect(readdirSync(directory)).not.toContain('messages.jsonl')
    } finally { rmSync(directory, { recursive: true, force: true }) }
  })

  it('migrates v1 without losing chat, receipt, memory, or relationship data and drops the obsolete connection', () => {
    const directory = mkdtempSync(join(tmpdir(), 'autochat-v1-'))
    try {
      const state = newState()
      const secret = { mode: 'encrypted', data: 'legacy-ciphertext' }
      const message = { role: 'user', kind: 'user', id: 'one', text: 'Tengo un examen de piano', ts: origin }
      writeFileSync(join(directory, 'settings.json'), JSON.stringify({ schemaVersion: 1, secret, name: 'Ada', model: 'legacy-model' }))
      writeFileSync(join(directory, 'state.json'), JSON.stringify({ ...state, schemaVersion: 1, timestamp: origin,
        relationship: { ...state.relationship, trust: 0.74 }, memory: { facts: [{ id: 'memory', ts: origin, text: 'Examen de piano', source: 'one', lastUsedAt: 0 }], episodes: [] } }))
      writeFileSync(join(directory, 'messages.jsonl'), `${JSON.stringify(message)}\n${JSON.stringify({ id: 'one', readAt: origin + 1000 })}\n`)
      const migrated = new Store(directory)
      expect(migrated.messages).toEqual([{ ...message, readAt: origin + 1000 }])
      expect(migrated.state.relationship.trust).toBe(0.74)
      expect(migrated.state.memory.facts).toEqual([{ id: 'memory', ts: origin, text: 'Examen de piano', sourceMessageId: 'one', lastUsedAt: 0, confidence: null, status: 'active' }])
      expect(migrated.settings).toMatchObject({ schemaVersion: 2, language: 'en', name: 'Ada', model: '', credentials: {} })
      expect(readFileSync(join(directory, 'settings.json'), 'utf8')).not.toContain('"secret"')
      expect(new Store(directory).state).toEqual(migrated.state)
    } finally { rmSync(directory, { recursive: true, force: true }) }
  })

  it('normalizes malformed persisted conversation preferences to safe defaults', () => {
    const directory = mkdtempSync(join(tmpdir(), 'autochat-preferences-'))
    try {
      writeFileSync(join(directory, 'settings.json'), JSON.stringify({ ...defaults, proactive: 'yes', simulateTyping: null, replyStyle: 'unexpected' }))
      const store = new Store(directory)
      expect(store.settings).toMatchObject({ proactive: true, simulateTyping: true, replyStyle: 'natural' })
    } finally { rmSync(directory, { recursive: true, force: true }) }
  })

  it('drops unsupported v2 connections without rebinding their keys and keeps official credentials', () => {
    const directory = mkdtempSync(join(tmpdir(), 'autochat-v2-'))
    try {
      writeFileSync(join(directory, 'settings.json'), JSON.stringify({ ...defaults, onboarded: true, baseUrl: 'http://retired.example', model: 'legacy-model',
        credentials: { anthropic: { baseUrl: 'http://retired.example', mode: 'encrypted', data: 'retired-key' },
          'openai-responses': { baseUrl: `${PROVIDERS['openai-responses'].baseUrl}/v1`, mode: 'encrypted', data: 'retained-key' } } }))
      expect(new Store(directory).settings).toMatchObject({ onboarded: true, model: '', baseUrl: PROVIDERS.anthropic.baseUrl,
        credentials: { 'openai-responses': { baseUrl: PROVIDERS['openai-responses'].baseUrl, mode: 'encrypted', data: 'retained-key' } } })
      expect(readFileSync(join(directory, 'settings.json'), 'utf8')).not.toMatch(/retired|legacy-model/u)
    } finally { rmSync(directory, { recursive: true, force: true }) }
  })
})
