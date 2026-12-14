export const PROVIDERS = {
  anthropic: { label: 'Anthropic Messages', baseUrl: 'https://api.anthropic.com' },
  'openai-chat': { label: 'OpenAI Chat Completions', baseUrl: 'https://api.openai.com' },
  'openai-responses': { label: 'OpenAI Responses', baseUrl: 'https://api.openai.com' },
  ollama: { label: 'Ollama', baseUrl: 'http://127.0.0.1:11434' },
} as const
export type ProviderId = keyof typeof PROVIDERS
export type Language = 'en' | 'es'
export const DEFAULT_CHARACTER = 'Curious, laid-back, with a dry sense of humor'
export const MAX_MESSAGE = 4000
export const HOUR = 3_600_000
export const DAY = 24 * HOUR
export const MINUTE = 60_000

export type Gender = 'ella' | 'él' | 'elle'
export type EmotionalMode = 'realistic' | 'soft' | 'off'
export type ReplyStyle = 'concise' | 'natural' | 'expressive'
export type Phase = 'warm' | 'cool' | 'distant' | 'blocked'
export type Kind = 'user' | 'reply' | 'opening' | 'initiative' | 'nudge' | 'followup' | 'withdrawal' | 'thread' | 'thread-followup'
export type Message = {
  id: string
  role: 'user' | 'assistant'
  text: string
  ts: number
  readAt?: number
  kind: Kind
  exchangeId?: string
  replyTo?: string
  threadId?: string
}

export type Preferences = {
  language: Language
  name: string
  gender: Gender
  character: string
  provider: ProviderId
  baseUrl: string
  model: string
  pace: number
  proactive: boolean
  simulateTyping: boolean
  replyStyle: ReplyStyle
  emotion: EmotionalMode
  notifications: boolean
  sound: boolean
  autostart: boolean
  startMinimized: boolean
  closeToTray: boolean
  onboarded: boolean
}
export type KeyStatus = 'encrypted' | 'unavailable'
export type SettingsView = Preferences & {
  keyStorage: Partial<Record<ProviderId, { baseUrl: string; status: KeyStatus }>>
  allowLocalEndpoint: boolean
}
export type SettingsInput = Partial<Preferences> & { apiKey?: string }

export type RelationEvent = { ts: number; kind: 'seen_unanswered' | 'hostile' | 'blocked' | 'repaired' | 'withdrawal' }
export type Grievance = { id: string; ts: number; summary: string; intensity: number; resolved: boolean }
export type SeenEntry = { exchangeId: string; seenAt: number; dueAt: number | null; nudges: number; recorded: boolean }
export type Relationship = {
  affection: number
  trust: number
  hurt: number
  mood: number
  block: { active: boolean; since?: number; reason?: string }
  events: RelationEvent[]
  seenUnanswered: SeenEntry[]
  grievances: Grievance[]
}
export type MemoryItem = { id: string; text: string; ts: number; sourceMessageId: string; confidence: number | null; status: 'active' | 'blocked'; lastUsedAt: number }
export type Memory = { facts: MemoryItem[]; episodes: MemoryItem[] }
export type BlockedTopic = { id: string; text: string; sourceMessageIds: string[] }
export type Thread = { id: string; summary: string; createdAt: number; dueAt?: number; status: 'open' | 'closed' | 'dropped'; sourceMessageId: string }
export type PublicRelationship = {
  phase: Phase
  block: Relationship['block']
  events: RelationEvent[]
  grievances: Grievance[]
  memory: Memory
  blockedTopics: BlockedTopic[]
  threads: Thread[]
}
export type Pending = { dueAt: number; attempts: number; firstFailureAt: number | null; failed: boolean; assessedId?: string }
export type Snapshot = {
  settings: SettingsView
  messages: Message[]
  relationship: PublicRelationship
  typing: boolean
  offline: boolean
  interrupted: ConnectionError | null
  connected: boolean
  paused: boolean
  muteUntil: number | null
  nextImpulseAt: number | null
  retryMessageId: string | null
}
export type ConnectionError = 'testingBusy' | 'invalidEndpoint' | 'invalidConnection' | 'keyRequired' | 'keyRejected' | 'rateLimited' | 'modelRejected' | 'emptyResponse' | 'connectionFailed' | 'ollamaNotRunning' | 'ollamaModelNotFound' | 'ollamaNoModels' | 'ollamaTimeout'
export type ConnectionResult = { ok: true; code: 'connected' } | { ok: false; code: ConnectionError }
export type ModelListInput = Pick<SettingsInput, 'provider' | 'baseUrl' | 'apiKey'>
export type ModelListResult = { ok: true; models: string[] } | { ok: false; code: ConnectionError | 'modelsUnavailable' }

export const IPC = {
  history: 'chat:history', send: 'chat:send', seen: 'chat:mark-seen', retry: 'chat:retry',
  settings: 'settings:set', test: 'settings:test', models: 'settings:models',
  pause: 'app:pause', mute: 'app:mute', reset: 'relationship:reset', forget: 'relationship:forget',
  editMemory: 'relationship:edit-memory', blockTopic: 'relationship:block-topic', unblockTopic: 'relationship:unblock-topic', closeThread: 'relationship:close-thread',
  wipe: 'app:wipe', export: 'chat:export', quit: 'app:quit', update: 'app:update', message: 'ai:message',
} as const

export interface AutoChatBridge {
  get(): Promise<Snapshot>
  send(text: string): Promise<void>
  seen(visible: boolean): Promise<void>
  retry(): Promise<void>
  save(input: SettingsInput): Promise<void>
  test(input: SettingsInput): Promise<ConnectionResult>
  models(input: ModelListInput): Promise<ModelListResult>
  pause(paused: boolean): Promise<void>
  mute(mode: 'one' | 'three' | 'tomorrow' | 'off'): Promise<void>
  reset(): Promise<void>
  forget(id: string): Promise<void>
  editMemory(id: string, text: string): Promise<void>
  blockTopic(id: string, text: string): Promise<void>
  unblockTopic(id: string): Promise<void>
  closeThread(id: string): Promise<void>
  wipe(): Promise<void>
  exportChat(): Promise<boolean>
  quit(): Promise<void>
  subscribe(listener: (snapshot: Snapshot) => void): () => void
  onMessage(listener: (message: Message) => void): () => void
  onOpenChat(listener: () => void): () => void
}
