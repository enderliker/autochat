import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DAY, HOUR, MINUTE } from '../src/shared/types'
import { Conversation } from '../src/main/conversation'
import { parseDraft } from '../src/main/parser'
import type { Prompt } from '../src/main/prompts'
import { Store } from '../src/main/store'

const origin = new Date(2026, 7, 1, 15).valueOf()
const cleanup: (() => void)[] = []

function fixture(available = true, output = '{"messages":["hola, qué bueno leerte"],"memory_add":["Toca el piano"]}', failure: unknown = new Error('offline fixture')) {
  vi.useFakeTimers({ now: origin })
  const draft = vi.fn(async (_prompt: Prompt) => {
    if (!available) throw failure
    return parseDraft(output)
  })
  const directory = mkdtempSync(join(tmpdir(), 'autochat-conversation-'))
  const store = new Store(directory)
  store.settings = { ...store.settings, onboarded: true }
  store.state.seed = 18
  const engine = new Conversation(store, { now: Date.now, delay: ms => ms }, { change() {}, delivered() {}, draft, error() {}, connected: () => true })
  cleanup.push(() => { engine.stop(); rmSync(directory, { recursive: true, force: true }) })
  return { engine, store, draft, directory }
}

afterEach(() => { cleanup.splice(0).forEach(dispose => dispose()); vi.useRealTimers() })

describe('flujo completo con reloj y proveedor simulados', () => {
  it('envía el saludo en segundo plano y lo marca visto solo al abrir', async () => {
    const { engine, store } = fixture()
    engine.start()
    await vi.advanceTimersByTimeAsync(3 * MINUTE)
    expect(store.messages[0]).toMatchObject({ kind: 'opening', role: 'assistant' })
    expect(store.messages[0].readAt).toBeUndefined()
    expect(store.state.unreadInitiatives).toBe(1)
    engine.setVisible(true)
    expect(store.messages[0].readAt).toBeDefined()
    expect(store.state.unreadInitiatives).toBe(0)
    expect(store.state.relationship.seenUnanswered).toHaveLength(1)
  })

  it('no consulta ni marca visto en pausa; responde una vez al reanudar', async () => {
    const { engine, store, draft } = fixture()
    engine.pause(true)
    engine.start()
    engine.send('Toco el piano')
    engine.send('Todos los jueves')
    await vi.advanceTimersByTimeAsync(2 * HOUR)
    expect(store.messages.every(message => !message.readAt)).toBe(true)
    expect(draft).not.toHaveBeenCalled()
    engine.pause(false)
    await vi.advanceTimersByTimeAsync(2 * MINUTE)
    expect(store.messages.filter(message => message.role === 'assistant')).toHaveLength(1)
    expect(store.messages.slice(0, 2).every(message => message.readAt)).toBe(true)
    expect(store.state.memory.facts[0].text).toBe('Toca el piano')
    expect(store.state.pending).toBeNull()
    expect(draft).toHaveBeenCalledTimes(1)
  })

  it('descarta pendientes de más de un día al reanudar', async () => {
    const { engine, store, draft } = fixture()
    engine.pause(true)
    engine.start()
    engine.send('mensaje antiguo')
    await vi.advanceTimersByTimeAsync(2 * DAY)
    engine.pause(false)
    await vi.advanceTimersByTimeAsync(20_000)
    expect(store.messages[0].readAt).toBeUndefined()
    expect(store.state.pendingIds).toEqual([])
    expect(draft).not.toHaveBeenCalled()
  })

  it('ignora en caliente durante el bloqueo y acepta una disculpa sin red', async () => {
    const { engine, store, draft } = fixture(false)
    store.state.relationship.block = { active: true, since: origin }
    store.state.relationship.hurt = 0.91
    engine.start()
    engine.send('contesta')
    await vi.advanceTimersByTimeAsync(30_000)
    expect(store.messages[0].readAt).toBeDefined()
    expect(engine.typing).toBe(false)
    expect(draft).not.toHaveBeenCalled()
    engine.send('perdón, me pasé')
    await vi.advanceTimersByTimeAsync(30_000)
    expect(draft).toHaveBeenCalledTimes(1)
    expect(store.state.relationship.block.active).toBe(false)
    expect(engine.offline).toBe(true)
  })

  it('expone el motivo de Ollama al interrumpirse la conexión y lo limpia al responder', async () => {
    const failure = Object.assign(new Error('fetch failed'), { reason: 'ollamaNotRunning' })
    const { engine, store, draft } = fixture(false, undefined, failure)
    engine.start()
    engine.send('hola')
    await vi.advanceTimersByTimeAsync(20_000)
    expect(engine.offline).toBe(true)
    expect(engine.interrupted).toBe('ollamaNotRunning')
    draft.mockImplementation(async () => parseDraft('{"messages":["aquí estoy"]}'))
    await vi.advanceTimersByTimeAsync(3 * MINUTE)
    expect(engine.interrupted).toBeNull()
    expect(engine.offline).toBe(false)
    expect(store.messages.filter(message => message.role === 'assistant')).toHaveLength(1)
  })

  it('no inventa un motivo para otros proveedores', async () => {
    const { engine } = fixture(false)
    engine.start()
    engine.send('hola')
    await vi.advanceTimersByTimeAsync(20_000)
    expect(engine.offline).toBe(true)
    expect(engine.interrupted).toBeNull()
  })

  it('acota la línea fría a una consulta diaria tras las primeras doce horas', async () => {
    const { engine, store, draft } = fixture()
    store.state.relationship.block = { active: true, since: origin - 13 * HOUR }
    engine.start()
    engine.send('hola')
    await vi.advanceTimersByTimeAsync(20_000)
    engine.send('hola otra vez')
    await vi.advanceTimersByTimeAsync(20_000)
    expect(draft).toHaveBeenCalledTimes(1)
    expect(store.messages.filter(message => message.role === 'assistant')).toHaveLength(1)
  })

  it('acota el backoff y conserva el mensaje para reintentar manualmente', async () => {
    const { engine, store, draft } = fixture(false)
    engine.start()
    engine.send('hola')
    await vi.advanceTimersByTimeAsync(31 * MINUTE)
    expect(engine.offline).toBe(true)
    expect(store.state.pending?.failed).toBe(true)
    expect(store.messages).toHaveLength(1)
    const calls = draft.mock.calls.length
    await vi.advanceTimersByTimeAsync(2 * HOUR)
    expect(draft.mock.calls.length).toBe(calls)
    engine.retry()
    await vi.advanceTimersByTimeAsync(1000)
    expect(draft.mock.calls.length).toBe(calls + 1)
  })

  it('recognizes natural requests for space without matching incidental mentions', () => {
    const requests = [
      'please don\'t message me anymore', 'don\'t text me again', 'leave me alone for a while',
      'I said leave me alone', 'oye, déjame en paz', 'ya no me escribas', 'no me escribas hoy',
      'por favor no me mandes mensajes por ahora', 'no me contactes', 'déjame de escribir', 'deja de escribirme',
      'please just leave me alone', 'ya déjame en paz', 'no me escribas más, por favor',
      'no me escribas, estoy ocupado', 'do not contact me until tomorrow',
      'the song is called Leave me alone',
    ]
    for (const message of requests) {
      const { engine, store } = fixture()
      engine.send(message)
      expect(store.state.contactOnHold, message).toBe(true)
    }
    for (const message of ['I need space for my new piano', 'I need space on the new shelving', 'the song is called "Leave me alone"', 'she said \'leave me alone\'']) {
      const { engine, store } = fixture()
      engine.send(message)
      expect(store.state.contactOnHold, message).toBe(false)
    }
  })

  it('uses the language of the latest message for the fallback reply', async () => {
    const { engine, store } = fixture(true, '{"send":false,"messages":["x"]}')
    store.settings.simulateTyping = false
    store.settings.proactive = false
    engine.start()
    engine.send('Hola, ¿cómo estás?')
    await vi.advanceTimersByTimeAsync(30_000)
    expect(store.messages.at(-1)).toMatchObject({ role: 'assistant', text: 'No sé bien qué decir.' })
  })

  it('batches three consecutive messages for 1.5 seconds when simulated typing is disabled', async () => {
    const { engine, store, draft } = fixture()
    store.settings.simulateTyping = false
    store.settings.proactive = false
    engine.start()
    engine.send('First message')
    engine.send('Second message')
    engine.send('Third message')
    await vi.advanceTimersByTimeAsync(1499)
    expect(draft).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(draft).toHaveBeenCalledTimes(1)
  })

  it('skips simulated read and typing delays when the preference is disabled', async () => {
    const { engine, store, draft } = fixture()
    store.settings.simulateTyping = false
    store.settings.proactive = false
    engine.start()
    engine.send('Hi')
    await vi.advanceTimersByTimeAsync(1500)
    expect(draft).toHaveBeenCalledTimes(1)
    expect(store.messages.at(-1)).toMatchObject({ role: 'assistant' })
  })

  it('replies after unreadable state recovery without forcing a relationship block', async () => {
    vi.useFakeTimers({ now: origin })
    const directory = mkdtempSync(join(tmpdir(), 'autochat-corrupt-state-'))
    writeFileSync(join(directory, 'state.json'), '{invalid json')
    const store = new Store(directory)
    expect(store.state.relationship.block.active).toBe(false)
    expect(store.state.contactOnHold).toBe(true)
    store.settings = { ...store.settings, onboarded: true }
    const draft = vi.fn(async () => parseDraft('{"messages":["Claro, cuéntame."]}'))
    const engine = new Conversation(store, { now: Date.now, delay: ms => ms }, {
      change() {}, delivered() {}, draft, error() {}, connected: () => true,
    })
    cleanup.push(() => { engine.stop(); rmSync(directory, { recursive: true, force: true }) })
    engine.start()
    engine.send('Hola')
    await vi.advanceTimersByTimeAsync(30_000)
    expect(draft).toHaveBeenCalledTimes(1)
    expect(store.messages.at(-1)).toMatchObject({ role: 'assistant', text: 'Claro, cuéntame.' })
  })

  it('allows replies but suppresses AI-initiated messages when proactive messages are disabled', async () => {
    const { engine, store, draft } = fixture()
    store.settings.proactive = false
    store.state.greetingPending = false
    engine.start()
    await vi.advanceTimersByTimeAsync(2 * DAY)
    expect(draft).not.toHaveBeenCalled()
    engine.send('Hola')
    await vi.advanceTimersByTimeAsync(30_000)
    expect(draft).toHaveBeenCalledTimes(1)
    expect(store.messages.filter(message => message.role === 'assistant')).toHaveLength(1)
  })

  it('respeta una petición explícita de no escribir y descarta impulsos viejos al arrancar', async () => {
    const { engine, store, draft } = fixture()
    store.state.greetingPending = false
    store.state.nextImpulseAt = origin - 3 * DAY
    engine.start()
    await vi.advanceTimersByTimeAsync(100)
    expect(draft).not.toHaveBeenCalled()
    expect(store.state.nextImpulseAt).toBeGreaterThan(origin)
    engine.send('no me escribas más')
    await vi.advanceTimersByTimeAsync(3 * DAY)
    expect(draft).toHaveBeenCalledTimes(1)
    expect(store.state.contactOnHold).toBe(true)
  })
})

async function threadFixture() {
  const { engine, store, draft, directory } = fixture()
  engine.start()
  engine.send('Mañana tengo un recital de piano')
  const sourceMessageId = store.messages[0].id
  draft.mockResolvedValueOnce(parseDraft(JSON.stringify({ messages: ['Qué bueno'], open_threads: [{ summary: 'El recital de piano', sourceMessageId, evidence: 'recital de piano' }],
    memory_add: [{ text: 'Tiene un recital de piano', sourceMessageId, confidence: 0.94 }] })))
  await vi.advanceTimersByTimeAsync(20_000)
  const thread = store.state.threads[0]
  expect(thread).toMatchObject({ sourceMessageId, status: 'open' })
  expect(thread.dueAt!).toBeGreaterThanOrEqual(thread.createdAt + DAY)
  function quiet() { store.state.nextImpulseAt = origin + 60 * DAY; store.state.followupAt = null; engine.wake() }
  quiet()
  return { engine, store, draft, thread, directory, quiet }
}

describe('hilos y control de memoria', () => {
  it('espera hasta la fecha y no hace más de un seguimiento aunque se vea el chat', async () => {
    const { engine, store, draft, thread, directory, quiet } = await threadFixture()
    vi.setSystemTime(thread.dueAt! - 30_000)
    engine.wake()
    await vi.advanceTimersByTimeAsync(29_000)
    expect(draft).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(2 * MINUTE)
    expect(draft).toHaveBeenCalledTimes(2)
    expect(store.messages.at(-1)).toMatchObject({ kind: 'thread', threadId: thread.id })
    engine.setVisible(true)
    quiet()
    expect(store.state.relationship.seenUnanswered).toEqual([])
    vi.setSystemTime(thread.dueAt!)
    engine.wake()
    await vi.advanceTimersByTimeAsync(2 * MINUTE)
    expect(store.messages.at(-1)).toMatchObject({ kind: 'thread-followup', threadId: thread.id })
    expect(thread.status).toBe('closed')
    expect(thread.dueAt).toBeUndefined()
    await vi.advanceTimersByTimeAsync(2 * DAY)
    expect(draft).toHaveBeenCalledTimes(3)
    expect(new Store(directory).state.threads[0].status).toBe('closed')
  })

  it('respeta pausa, bloqueo, silencio, contacto en espera y avisos silenciados', async () => {
    const { engine, store, draft, thread } = await threadFixture()
    engine.pause(true)
    vi.setSystemTime(thread.dueAt!)
    engine.wake()
    await vi.advanceTimersByTimeAsync(MINUTE)
    expect(draft).toHaveBeenCalledTimes(1)
    store.state.relationship.block.active = true
    engine.pause(false)
    await vi.advanceTimersByTimeAsync(MINUTE)
    expect(draft).toHaveBeenCalledTimes(1)
    store.state.relationship.block.active = false
    store.state.contactOnHold = true
    engine.wake()
    await vi.advanceTimersByTimeAsync(MINUTE)
    expect(draft).toHaveBeenCalledTimes(1)
    store.state.contactOnHold = false
    store.state.unreadInitiatives = 3
    engine.wake()
    await vi.advanceTimersByTimeAsync(MINUTE)
    expect(draft).toHaveBeenCalledTimes(1)
    engine.mute('one')
    store.state.unreadInitiatives = 0
    engine.wake()
    await vi.advanceTimersByTimeAsync(30 * MINUTE)
    expect(draft).toHaveBeenCalledTimes(1)
    engine.mute('off')
    await vi.advanceTimersByTimeAsync(2 * MINUTE)
    expect(draft).toHaveBeenCalledTimes(2)
    expect(store.messages.at(-1)?.kind).toBe('thread')
  })

  it('cierra por respuesta y no reabre el mismo tema en el mismo turno', async () => {
    const { engine, store, draft, thread } = await threadFixture()
    engine.send('Ya toqué en el recital de piano')
    draft.mockResolvedValueOnce(parseDraft(JSON.stringify({ messages: ['Me alegra'], close_threads: [thread.id],
      open_threads: [{ summary: thread.summary, evidence: thread.evidence, sourceMessageId: store.messages.at(-1)!.id }] })))
    await vi.advanceTimersByTimeAsync(MINUTE)
    expect(thread.status).toBe('closed')
    expect(store.state.threads).toHaveLength(1)
  })

  it('no insiste si el usuario respondió a la pregunta aunque no haya contado el resultado', async () => {
    const { engine, store, draft, thread, quiet } = await threadFixture()
    vi.setSystemTime(thread.dueAt!)
    engine.wake()
    await vi.advanceTimersByTimeAsync(2 * MINUTE)
    expect(store.messages.at(-1)?.kind).toBe('thread')
    engine.send('Te cuento luego')
    await vi.advanceTimersByTimeAsync(2 * MINUTE)
    quiet()
    expect(thread.status).toBe('open')
    expect(thread.dueAt).toBeUndefined()
    await vi.advanceTimersByTimeAsync(2 * DAY)
    expect(draft).toHaveBeenCalledTimes(3)
    engine.closeThread(thread.id)
    expect(thread.status).toBe('closed')
  })

  it('no expone el hilo a una iniciativa normal antes de la fecha', async () => {
    const { engine, store, draft } = await threadFixture()
    store.state.nextImpulseAt = Date.now() + 9 * MINUTE
    engine.wake()
    await vi.advanceTimersByTimeAsync(12 * MINUTE)
    const prompt = draft.mock.calls.find(([entry]) => entry.instruction.startsWith('Start a conversation'))?.[0]
    expect(prompt).toBeDefined()
    expect(JSON.stringify(prompt)).not.toMatch(/piano|recital/iu)
  })

  it('edita memoria, omite temas bloqueados del contexto, conserva el veto al borrar y cierra el hilo asociado', async () => {
    const { engine, store, draft, thread } = await threadFixture()
    const item = store.state.memory.facts[0]
    engine.editMemory(item.id, 'El recital es mañana')
    expect(item).toMatchObject({ text: 'El recital es mañana', confidence: null, sourceMessageId: thread.sourceMessageId })
    engine.blockTopic(item.id, 'piano')
    expect(item.status).toBe('blocked')
    expect(thread.status).toBe('dropped')
    engine.forget(item.id)
    engine.send('Volví del PÍANO. ¿Charlamos?')
    await vi.advanceTimersByTimeAsync(20_000)
    const prompt = draft.mock.lastCall?.[0]
    expect(JSON.stringify(prompt)).not.toMatch(/piano|píano|recital|qué bueno/iu)
    expect(store.state.memory.facts).toEqual([])
    expect(store.state.blockedTopics).toHaveLength(1)
  })

  it('cierra un hilo al borrar su recuerdo asociado', async () => {
    const { engine, store, thread } = await threadFixture()
    engine.forget(store.state.memory.facts[0].id)
    expect(store.state.memory.facts).toEqual([])
    expect(thread.status).toBe('closed')
  })
})
