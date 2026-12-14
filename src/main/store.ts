import { randomBytes } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { languageOf } from '../shared/i18n'
import { isModelId } from '../shared/providerUrl'
import { DAY, DEFAULT_CHARACTER, PROVIDERS, type BlockedTopic, type Memory, type MemoryItem, type Message, type Pending, type Preferences, type ProviderId, type Relationship } from '../shared/types'
import { isProvider, normalizeBaseUrl } from './providers/config'
import { newRelationship } from './relationship'
import { finishThread, type PendingThread } from './threads'
import { clamp } from './time'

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
  provider: 'anthropic', baseUrl: PROVIDERS.anthropic.baseUrl, model: '', credentials: {}, pace: 4, proactive: true, simulateTyping: true, replyStyle: 'natural', emotion: 'soft', notifications: true, sound: true,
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
  const memories = [...value.memory.facts, ...value.memory.episodes]
  if (value.schemaVersion === 1) return memories.every((item: unknown) => isRecord(item) && typeof item.id === 'string' &&
    typeof item.text === 'string' && typeof item.source === 'string' && Number.isFinite(item.ts))
  return typeof relation.block.active === 'boolean' && ['affection', 'trust', 'hurt'].every(key => Number.isFinite(relation[key]) && relation[key] >= 0 && relation[key] <= 1) &&
    Number.isFinite(relation.mood) && relation.mood >= -1 && relation.mood <= 1 &&
    ['timestamp', 'relationAt', 'lastInitiativeAt', 'lastBlockedReplyAt', 'lastApologyAttemptAt', 'lastUserAt'].every(key => Number.isFinite(value[key])) &&
    Number.isInteger(value.seed) && value.seed >= 0 && value.seed <= 0xffffffff && Number.isInteger(value.unreadInitiatives) && value.unreadInitiatives >= 0 &&
    Number.isFinite(value.energy) && value.energy >= 0 && value.energy <= 1 && Number.isFinite(value.engagement) && value.engagement >= 0 && value.engagement <= 1 &&
    ['paused', 'contactOnHold', 'greetingPending'].every(key => typeof value[key] === 'boolean') &&
    ['muteUntil', 'nextImpulseAt', 'followupAt', 'withdrawalAt'].every(key => value[key] === null || Number.isFinite(value[key])) &&
    relation.events.every((item: unknown) => isRecord(item) && Number.isFinite(item.ts) && ['seen_unanswered', 'hostile', 'blocked', 'repaired', 'withdrawal'].includes(item.kind)) &&
    relation.seenUnanswered.every((item: unknown) => isRecord(item) && typeof item.exchangeId === 'string' && Number.isFinite(item.seenAt) && (item.dueAt === null || Number.isFinite(item.dueAt)) && Number.isInteger(item.nudges) && typeof item.recorded === 'boolean') &&
    relation.grievances.every((item: unknown) => isRecord(item) && typeof item.id === 'string' && typeof item.summary === 'string' && Number.isFinite(item.intensity) && typeof item.resolved === 'boolean') &&
    memories.every((item: unknown) => isRecord(item) && typeof item.id === 'string' && typeof item.text === 'string' && typeof item.sourceMessageId === 'string' && Number.isFinite(item.ts) && Number.isFinite(item.lastUsedAt) && ['active', 'blocked'].includes(item.status) && (item.confidence === null || Number.isFinite(item.confidence))) &&
    Array.isArray(value.blockedTopics) && value.blockedTopics.every((item: unknown) => isRecord(item) && typeof item.id === 'string' && typeof item.text === 'string' && Array.isArray(item.sourceMessageIds) && item.sourceMessageIds.every((id: unknown) => typeof id === 'string')) &&
    Array.isArray(value.threads) && value.threads.every((item: unknown) => isRecord(item) && typeof item.id === 'string' && typeof item.summary === 'string' && typeof item.sourceMessageId === 'string' && typeof item.evidence === 'string' && Number.isFinite(item.createdAt) && ['open', 'closed', 'dropped'].includes(item.status)) &&
    Array.isArray(value.pendingIds) && value.pendingIds.every((id: unknown) => typeof id === 'string') &&
    (value.pending === null || (isRecord(value.pending) && Number.isFinite(value.pending.dueAt) && Number.isInteger(value.pending.attempts) && typeof value.pending.failed === 'boolean' && (value.pending.firstFailureAt === null || Number.isFinite(value.pending.firstFailureAt))))
}

function quarantine(path: string): void {
  if (existsSync(path)) renameSync(path, `${path}.corrupt-${Date.now()}-${randomBytes(3).toString('hex')}`)
}

function recoverState(value: Record<string, any>, fallback: State): State {
  const recovered: State = { ...fallback, ...value, schemaVersion: 2 }
  const source = isRecord(value.relationship) ? value.relationship : {}
  const relation = { ...fallback.relationship, ...source }
  relation.block = isRecord(source.block) && typeof source.block.active === 'boolean'
    ? { ...fallback.relationship.block, ...source.block }
    : { active: false }
  relation.events = Array.isArray(source.events) ? source.events.filter((item: unknown) => isRecord(item) && Number.isFinite(item.ts) && ['seen_unanswered', 'hostile', 'blocked', 'repaired', 'withdrawal'].includes(item.kind)) : []
  relation.seenUnanswered = Array.isArray(source.seenUnanswered) ? source.seenUnanswered.filter((item: unknown) => isRecord(item) && typeof item.exchangeId === 'string' && Number.isFinite(item.seenAt) && (item.dueAt === null || Number.isFinite(item.dueAt)) && Number.isInteger(item.nudges) && typeof item.recorded === 'boolean') : []
  relation.grievances = Array.isArray(source.grievances) ? source.grievances.filter((item: unknown) => isRecord(item) && typeof item.id === 'string' && Number.isFinite(item.ts) && typeof item.summary === 'string' && Number.isFinite(item.intensity) && typeof item.resolved === 'boolean') : []
  for (const key of ['affection', 'trust', 'hurt'] as const) relation[key] = Number.isFinite(source[key]) ? clamp(source[key]) : fallback.relationship[key]
  relation.mood = Number.isFinite(source.mood) ? clamp(source.mood, -1, 1) : fallback.relationship.mood
  recovered.relationship = relation
  const memory = isRecord(value.memory) ? value.memory : {}
  const cleanMemory = (items: unknown) => Array.isArray(items) ? items.filter((item: unknown) => isRecord(item) && typeof item.id === 'string' && typeof item.text === 'string' && typeof item.sourceMessageId === 'string' && Number.isFinite(item.ts) && Number.isFinite(item.lastUsedAt) && ['active', 'blocked'].includes(item.status) && (item.confidence === null || Number.isFinite(item.confidence))) : []
  recovered.memory = { facts: cleanMemory(memory.facts), episodes: cleanMemory(memory.episodes) }
  recovered.blockedTopics = Array.isArray(value.blockedTopics) ? value.blockedTopics.filter((item: unknown) => isRecord(item) && typeof item.id === 'string' && typeof item.text === 'string' && Array.isArray(item.sourceMessageIds)) : []
  recovered.threads = Array.isArray(value.threads) ? value.threads.filter((item: unknown) => isRecord(item) && typeof item.id === 'string' && typeof item.summary === 'string' && typeof item.sourceMessageId === 'string' && typeof item.evidence === 'string' && Number.isFinite(item.createdAt) && ['open', 'closed', 'dropped'].includes(item.status)) : []
  recovered.pendingIds = Array.isArray(value.pendingIds) ? value.pendingIds.filter((id: unknown) => typeof id === 'string') : []
  recovered.pending = isRecord(value.pending) && Number.isFinite(value.pending.dueAt) && Number.isInteger(value.pending.attempts) &&
    typeof value.pending.failed === 'boolean' && (value.pending.firstFailureAt === null || Number.isFinite(value.pending.firstFailureAt))
    ? value.pending as Pending : null
  const booleanFields = ['paused', 'contactOnHold'] as const
  for (const key of booleanFields) recovered[key] = typeof value[key] === 'boolean' ? value[key] : key === 'contactOnHold'
  recovered.greetingPending = typeof value.greetingPending === 'boolean' ? value.greetingPending : false
  for (const key of ['timestamp', 'relationAt', 'lastInitiativeAt', 'lastBlockedReplyAt', 'lastApologyAttemptAt', 'lastUserAt'] as const) {
    if (!Number.isFinite(value[key])) recovered[key] = fallback[key]
  }
  recovered.unreadInitiatives = Number.isFinite(value.unreadInitiatives) ? Math.max(0, Math.floor(value.unreadInitiatives)) : fallback.unreadInitiatives
  recovered.energy = Number.isFinite(value.energy) ? clamp(value.energy) : fallback.energy
  recovered.engagement = Number.isFinite(value.engagement) ? clamp(value.engagement) : fallback.engagement
  recovered.seed = Number.isInteger(value.seed) ? value.seed >>> 0 : fallback.seed
  for (const key of ['muteUntil', 'nextImpulseAt', 'followupAt', 'withdrawalAt'] as const) if (value[key] !== null && !Number.isFinite(value[key])) recovered[key] = null
  return recovered
}

function loadVersioned<T extends { schemaVersion: 2 }, Legacy extends { schemaVersion: 1 }>(path: string, fallback: T, migrate: (value: Legacy) => T, validate: (value: Record<string, any>) => boolean, recover?: (value: Record<string, any>, fallback: T) => T): { value: T; migrated: boolean; recovered: boolean } {
  if (!existsSync(path)) return { value: fallback, migrated: false, recovered: false }
  let value: unknown
  try { value = JSON.parse(readFileSync(path, 'utf8')) } catch {
    quarantine(path)
    return { value: recover ? recover({}, fallback) : fallback, migrated: false, recovered: true }
  }
  if (!isRecord(value)) {
    quarantine(path)
    return { value: recover ? recover({}, fallback) : fallback, migrated: false, recovered: true }
  }
  if (value.schemaVersion === 2 && !validate(value) && recover) {
    quarantine(path)
    return { value: recover(value, fallback), migrated: false, recovered: true }
  }
  if (!validate(value)) {
    quarantine(path)
    return { value: recover ? recover({}, fallback) : fallback, migrated: false, recovered: true }
  }
  if (value.schemaVersion === 2) return { value: { ...fallback, ...value } as T, migrated: false, recovered: false }
  return { value: migrate(value as Legacy), migrated: true, recovered: false }
}
function supportedSettings(settings: StoredSettings, development: boolean): StoredSettings {
  const provider = isProvider(settings.provider) ? settings.provider : defaults.provider
  const credentials: StoredSettings['credentials'] = {}
  for (const [id, value] of Object.entries(settings.credentials ?? {})) {
    if (!isProvider(id) || id === 'ollama' || value?.mode !== 'encrypted' || typeof value.data !== 'string' || !value.data) continue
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
  return { ...settings, language: languageOf(settings.language), provider, baseUrl, model, credentials,
    proactive: typeof settings.proactive === 'boolean' ? settings.proactive : defaults.proactive,
    simulateTyping: typeof settings.simulateTyping === 'boolean' ? settings.simulateTyping : defaults.simulateTyping,
    replyStyle: ['concise', 'natural', 'expressive'].includes(settings.replyStyle) ? settings.replyStyle : defaults.replyStyle }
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
  recoveredData = false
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
    }, validState, recoverState)
    this.settings = supportedSettings(settings.value, development)
    this.state = state.value
    this.recoveredData = settings.recovered || state.recovered
    const legacySilenceBlock = this.state.relationship.block.reason === 'Varios mensajes vistos sin respuesta'
    if (legacySilenceBlock) this.state.relationship.block = { active: false }
    this.loadHistory()
    if (settings.migrated || settings.recovered || JSON.stringify(settings.value) !== JSON.stringify(this.settings)) this.saveSettings(this.settings)
    if (state.migrated || state.recovered || legacySilenceBlock) this.saveState()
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
      this.recoveredData = true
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
      (entry.role === 'user' || entry.role === 'assistant') && typeof entry.text === 'string' && Number.isFinite(entry.ts) && typeof entry.kind === 'string'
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
    for (const file of readdirSync(this.root)) {
      if (/^(?:messages\.jsonl|settings\.json|state\.json)\.corrupt-/u.test(file)) rmSync(join(this.root, file), { force: true })
    }
    rmSync(this.journal, { force: true })
    rmSync(this.logDir, { recursive: true, force: true })
    this.messages = []
    this.index.clear()
    this.state = newState()
    this.saveState()
    this.saveSettings({ ...defaults })
    this.recoveredData = false
  }
}
