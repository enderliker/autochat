import { randomBytes } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { languageOf } from '../shared/i18n'
import { isModelId } from '../shared/providerUrl'
import { DAY, DEFAULT_CHARACTER, PROVIDERS, type BlockedTopic, type Memory, type MemoryItem, type Message, type Pending, type Preferences, type ProviderId, type Relationship } from '../shared/types'
import { isProvider, normalizeBaseUrl } from './providers/config'
import { newRelationship } from './relationship'
import { finishThread, type PendingThread } from './threads'

export type SavedSecret = { mode: 'encrypted'; data: string }
export type Credential = SavedSecret & { baseUrl: string }
export type StoredSettings = Preferences & { schemaVersion: 2; credentials: Partial<Record<ProviderId, Credential>> }
export type State = {
  schemaVersion: 2
  timestamp: number
  relationAt: number
  seed: number
  paused: boolean
  contactOnHold: boolean
  muteUntil: number | null
  nextImpulseAt: number | null
  followupAt: number | null
  withdrawalAt: number | null
  lastInitiativeAt: number
  lastBlockedReplyAt: number
  lastApologyAttemptAt: number
  lastUserAt: number
  unreadInitiatives: number
  greetingPending: boolean
  energy: number
  engagement: number
  relationship: Relationship
  memory: Memory
  blockedTopics: BlockedTopic[]
  threads: PendingThread[]
  pending: Pending | null
  pendingIds: string[]
}

export const defaults: StoredSettings = {
  schemaVersion: 2, language: 'en', name: 'Vera', gender: 'ella', character: DEFAULT_CHARACTER,
  provider: 'anthropic', baseUrl: PROVIDERS.anthropic.baseUrl, model: '', credentials: {}, pace: 4, proactive: true, emotion: 'soft', notifications: true, sound: true,
  autostart: false, startMinimized: false, closeToTray: true, onboarded: false,
}

export const newState = (): State => ({
  schemaVersion: 2, timestamp: 0, relationAt: 0, seed: randomBytes(4).readUInt32LE(), paused: false, contactOnHold: false, muteUntil: null,
  nextImpulseAt: null, followupAt: null, withdrawalAt: null, lastInitiativeAt: 0, lastBlockedReplyAt: 0,
  lastApologyAttemptAt: 0, lastUserAt: 0, unreadInitiatives: 0, greetingPending: true, energy: 0.5,
  engagement: 0.5, relationship: newRelationship(), memory: { facts: [], episodes: [] }, blockedTopics: [], threads: [], pending: null, pendingIds: [],
})

type JournalEntry = Message | { id: string; readAt: number }

type LegacySettings = Partial<Omit<StoredSettings, 'schemaVersion'>> & { schemaVersion: 1; secret?: unknown }
type LegacyMemoryItem = Omit<MemoryItem, 'sourceMessageId' | 'confidence' | 'status'> & { source: string }
type LegacyState = Omit<State, 'schemaVersion' | 'memory' | 'blockedTopics' | 'threads'> & {
  schemaVersion: 1; memory: { facts: LegacyMemoryItem[]; episodes: LegacyMemoryItem[] }
}

const isRecord = (value: unknown): value is Record<string, any> => Boolean(value) && typeof value === 'object' && !Array.isArray(value)

function validState(value: Record<string, any>): boolean {
  const relation = value.relationship
  if (value.schemaVersion !== 1 && value.schemaVersion !== 2) return false
  if (!isRecord(relation) || !isRecord(relation.block) || !Array.isArray(relation.events) ||
      !Array.isArray(relation.seenUnanswered) || !Array.isArray(relation.grievances) ||
      !isRecord(value.memory) || !Array.isArray(value.memory.facts) || !Array.isArray(value.memory.episodes)) return false
  if (value.schemaVersion === 2 && (!Array.isArray(value.blockedTopics) || !Array.isArray(value.threads) || !Array.isArray(value.pendingIds))) return false
  const memories = [...value.memory.facts, ...value.memory.episodes]
  if (value.schemaVersion === 1) return memories.every(item => isRecord(item) && typeof item.id === 'string' &&
    typeof item.text === 'string' && typeof item.source === 'string' && Number.isFinite(item.ts))
  if (!memories.every(item => isRecord(item) && typeof item.id === 'string' && typeof item.text === 'string' &&
      typeof item.sourceMessageId === 'string' && Number.isFinite(item.ts))) return false
  return typeof relation.block.active === 'boolean' && relation.events.every(isRecord) &&
    relation.seenUnanswered.every((entry: unknown) => isRecord(entry) && typeof entry.exchangeId === 'string') &&
    relation.grievances.every((entry: unknown) => isRecord(entry) && typeof entry.id === 'string') &&
    value.blockedTopics.every((topic: unknown) => isRecord(topic) && typeof topic.text === 'string' && Array.isArray(topic.sourceMessageIds)) &&
    value.threads.every((thread: unknown) => isRecord(thread) && typeof thread.id === 'string' && typeof thread.summary === 'string') &&
    value.pendingIds.every((id: unknown) => typeof id === 'string') &&
    (value.pending === null || (isRecord(value.pending) && Number.isFinite(value.pending.dueAt) && Number.isInteger(value.pending.attempts)))
}

function quarantine(path: string): void {
  if (existsSync(path)) renameSync(path, `${path}.corrupt-${Date.now()}-${randomBytes(3).toString('hex')}`)
}

function loadVersioned<T extends { schemaVersion: 2 }, Legacy extends { schemaVersion: 1 }>(path: string, fallback: T, migrate: (value: Legacy) => T, validate: (value: Record<string, any>) => boolean): { value: T; migrated: boolean } {
  if (!existsSync(path)) return { value: fallback, migrated: false }
  let value: unknown
  try { value = JSON.parse(readFileSync(path, 'utf8')) } catch {
    quarantine(path)
    return { value: fallback, migrated: false }
  }
  if (!isRecord(value) || !validate(value)) {
    quarantine(path)
    return { value: fallback, migrated: false }
  }
  if (value.schemaVersion === 2) return { value: { ...fallback, ...value } as T, migrated: false }
  return { value: migrate(value as Legacy), migrated: true }
}

function supportedSettings(settings: StoredSettings, development: boolean): StoredSettings {
  const provider = isProvider(settings.provider) ? settings.provider : defaults.provider
  const credentials: StoredSettings['credentials'] = {}
  for (const [id, value] of Object.entries(settings.credentials ?? {})) {
    if (!isProvider(id) || value?.mode !== 'encrypted' || typeof value.data !== 'string' || !value.data) continue
    try { credentials[id] = { mode: 'encrypted', data: value.data, baseUrl: normalizeBaseUrl(id, value.baseUrl, development) } } catch { continue }
  }
  let baseUrl = PROVIDERS[provider].baseUrl as string
  let model = ''
  if (provider === settings.provider) {
    try {
      baseUrl = normalizeBaseUrl(provider, settings.baseUrl, development)
      model = isModelId(settings.model) ? settings.model : ''
    } catch { model = '' }
  }
  return { ...settings, language: languageOf(settings.language), provider, baseUrl, model, credentials }
}

export function atomicWrite(path: string, text: string): void {
  const tmp = `${path}.${randomBytes(6).toString('hex')}.tmp`
  writeFileSync(tmp, text, { mode: 0o600, flag: 'wx' })
  try { renameSync(tmp, path) } finally { rmSync(tmp, { force: true }) }
}

export interface ConversationStore {
  settings: StoredSettings
  state: State
  messages: Message[]
  saveState(): void
  append(message: Message): void
  markRead(ids: string[], now: number): void
}

export class Store implements ConversationStore {
  settings: StoredSettings
  state: State
  messages: Message[] = []
  private index = new Map<string, Message>()
  private journal: string
  private logDir: string

  constructor(private readonly root: string, development = false) {
    mkdirSync(root, { recursive: true, mode: 0o700 })
    this.journal = join(root, 'messages.jsonl')
    this.logDir = join(root, 'logs')
    const settings = loadVersioned(join(root, 'settings.json'), { ...defaults, credentials: {} }, (previous: LegacySettings): StoredSettings => {
      const { secret, ...fields } = previous
      return { ...defaults, ...fields, schemaVersion: 2, provider: defaults.provider, baseUrl: defaults.baseUrl, model: '', credentials: {} }
    }, value => (value.schemaVersion === 1 || value.schemaVersion === 2) && (value.credentials === undefined || isRecord(value.credentials)))
    const initialState = newState()
    const state = loadVersioned(join(root, 'state.json'), initialState, (previous: LegacyState): State => {
      const migrateItem = ({ source, ...item }: LegacyMemoryItem): MemoryItem => ({ ...item, sourceMessageId: source, confidence: null, status: 'active' })
      return { ...initialState, ...previous, schemaVersion: 2,
        memory: { facts: previous.memory.facts.map(migrateItem), episodes: previous.memory.episodes.map(migrateItem) } }
    }, validState)
    this.settings = supportedSettings(settings.value, development)
    this.state = state.value
    const legacySilenceBlock = this.state.relationship.block.reason === 'Varios mensajes vistos sin respuesta'
    if (legacySilenceBlock) this.state.relationship.block = { active: false }
    this.loadHistory()
    if (settings.migrated || JSON.stringify(settings.value) !== JSON.stringify(this.settings)) this.saveSettings(this.settings)
    if (state.migrated || legacySilenceBlock) this.saveState()
  }

  private loadHistory(): void {
    if (!existsSync(this.journal)) return
    const text = readFileSync(this.journal, 'utf8')
    const lines = text.split('\n')
    let repaired = false
    const validLines: string[] = []
    for (const line of lines) {
      if (!line.trim()) continue
      try {
        const entry: unknown = JSON.parse(line)
        if (!isRecord(entry) || !this.validJournalEntry(entry)) throw new Error('Invalid journal entry')
        this.replay(entry as JournalEntry)
        validLines.push(line)
      } catch { repaired = true }
    }
    if (repaired) {
      atomicWrite(`${this.journal}.corrupt-${Date.now()}-${randomBytes(3).toString('hex')}`, text)
      atomicWrite(this.journal, validLines.map(entry => `${entry}\n`).join(''))
    } else if (lines.at(-1)?.trim()) this.write('\n')
    const latestThreads = new Map(this.messages.filter(message => message.threadId).map(message => [message.threadId, message]))
    for (const thread of this.state.threads) {
      if (thread.status !== 'open') continue
      const delivered = latestThreads.get(thread.id)
      if (delivered?.kind === 'thread-followup') finishThread(thread)
      else if (delivered?.kind === 'thread' && thread.askedAt === undefined) {
        thread.askedAt = delivered.ts
        thread.dueAt = delivered.ts + DAY
        this.state.lastInitiativeAt = Math.max(this.state.lastInitiativeAt, delivered.ts)
      }
    }
    const lastUser = this.messages.findLast(message => message.role === 'user')
    const deliveredTo = this.messages.findLast(message => Boolean(message.replyTo))?.replyTo
    const remainingMessages = this.messages.slice(this.messages.findIndex(message => message.id === deliveredTo) + 1)
    const remainingIds = new Set(remainingMessages.map(message => message.id))
    const untracked = remainingMessages.filter(message => message.role === 'user' && !message.readAt && !this.state.pendingIds.includes(message.id) && message.ts >= this.state.timestamp)
    const remaining = this.state.pendingIds.filter(id => remainingIds.has(id))
    this.state.pendingIds = [...remaining, ...untracked.map(message => message.id)]
    if (this.state.pendingIds.length === 0) this.state.pending = null
    else if (!this.state.pending || untracked.length) this.state.pending = { dueAt: lastUser?.ts ?? 0, attempts: 0, firstFailureAt: null, failed: false }
  }

  private validJournalEntry(entry: Record<string, any>): boolean {
    if ('role' in entry) return typeof entry.id === 'string' && entry.id.length > 0 &&
      (entry.role === 'user' || entry.role === 'assistant') && typeof entry.text === 'string' &&
      Number.isFinite(entry.ts) && typeof entry.kind === 'string'
    return typeof entry.id === 'string' && Number.isFinite(entry.readAt)
  }

  private replay(entry: JournalEntry): void {
    if ('role' in entry) {
      this.messages.push(entry)
      this.index.set(entry.id, entry)
    } else {
      const message = this.index.get(entry.id)
      if (message) message.readAt = entry.readAt
    }
  }

  private write(text: string): void { appendFileSync(this.journal, text, { mode: 0o600 }) }

  saveState(): void { atomicWrite(join(this.root, 'state.json'), JSON.stringify(this.state)) }

  saveSettings(settings: StoredSettings): void {
    atomicWrite(join(this.root, 'settings.json'), JSON.stringify(settings))
    this.settings = settings
  }

  append(message: Message): void {
    this.write(`${JSON.stringify(message)}\n`)
    this.replay(message)
  }

  markRead(ids: string[], now: number): void {
    const receipts = ids.filter(id => this.index.has(id) && !this.index.get(id)?.readAt).map(id => ({ id, readAt: now }))
    if (!receipts.length) return
    this.write(receipts.map(item => `${JSON.stringify(item)}\n`).join(''))
    receipts.forEach(receipt => this.replay(receipt))
  }

  log(operation: 'generate' | 'test' | 'models' | 'runtime' | 'notification', status: string, tokens?: { input: number; output: number }): void {
    mkdirSync(this.logDir, { recursive: true, mode: 0o700 })
    appendFileSync(join(this.logDir, 'main.log'), `${JSON.stringify({ ts: new Date().toISOString(), operation, status, tokens })}\n`, { mode: 0o600 })
  }

  clear(): void {
    rmSync(this.journal, { force: true })
    rmSync(this.logDir, { recursive: true, force: true })
    this.messages = []
    this.index.clear()
    this.state = newState()
    this.saveState()
    this.saveSettings({ ...defaults })
  }
}
