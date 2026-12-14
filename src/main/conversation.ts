import { randomUUID } from 'node:crypto'
import { DAY, HOUR, MAX_MESSAGE, MINUTE, type ConnectionError, type Kind, type Message } from '../shared/types'
import { appError } from '../shared/i18n'
import { bubbles, chatLanguage, readingDelay, typingDelay } from './humanize'
import { remember } from './memory'
import { cleanText, type Draft } from './parser'
import { buildPrompt, type Intent, type Prompt } from './prompts'
import { applyAssessment, applyUser, canTimeRepair, decay, event, mayReplyBlocked, newRelationship, phase, repair, signals } from './relationship'
import { afterWake, initiativeNotBefore, INITIATIVE_GAP, nextEnergy, nextImpulse, randomFrom, WAKE_GRACE } from './scheduler'
import { evaluateSeen, nudgeDelivered, trackSeen } from './seen'
import type { ConversationStore } from './store'
import { deferredTopics, finishThread, maintainThreads, recordThreads, threadHistory, THREAD_LIFETIME, type PendingThread } from './threads'
import { between, type Clock } from './time'
import { containsTopic, filteredHistory, isBlocked, normalizeTopic } from './topics'

type Effects = {
  change(): void
  delivered(message: Message, first: boolean): void
  draft(prompt: Prompt, signal: AbortSignal): Promise<Draft>
  error(): void
  connected(): boolean
}

const spaceRequestPhrase = /\b(?:ya no me (?:escribas|mandes mensajes)|no me (?:escribas|mandes mensajes|vuelvas a escribir|contactes)|dejame (?:en paz|de escribir)|deja de escribirme|no quiero que me escribas|do not (?:contact|message|text|write to) me|don['’]?t (?:contact|message|text|write to) me|stop (?:contacting|messaging|texting|writing to) me|leave me alone|give me space|i need space(?!\s+(?:for|on)\b))\b/iu
const interruptionReasons = new Set<ConnectionError>(['ollamaNotRunning', 'ollamaModelNotFound', 'ollamaTimeout'])

function interruptionReason(error: unknown): ConnectionError | null {
  if (!(error instanceof Error)) return null
  const reason = (error as Error & { reason?: unknown }).reason
  return typeof reason === 'string' && interruptionReasons.has(reason as ConnectionError) ? reason as ConnectionError : null
}

const quotedText = /"[^"\r\n]*"|“[^”\r\n]*”|‘[^’\r\n]*’|(?<![\p{L}\p{N}])'[^'\r\n]*'/gu

function explicitlyAskedForSpace(text: string): boolean {
  const unquoted = text.replace(quotedText, ' ')
  const normalized = unquoted.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
  return spaceRequestPhrase.test(normalized)
}

export class Conversation {
  typing = false
  offline = false
  interrupted: ConnectionError | null = null
  private visible = false
  private timer?: ReturnType<typeof setTimeout>
  private job?: { abort: AbortController; proactive: boolean; threadId?: string }
  private running = false
  private resumed = false
  private absence = false

  constructor(private readonly store: ConversationStore, private readonly clock: Clock, private readonly effects: Effects) {}

  private get state() { return this.store.state }
  private get relation() { return this.state.relationship }
  private get now() { return this.clock.now() }
  private get random() { return randomFrom(this.state) }
  private get enabled() { return this.store.settings.onboarded && this.effects.connected() && !this.state.paused }

  start(): void {
    this.running = true
    this.wake()
  }

  stop(): void {
    this.running = false
    clearTimeout(this.timer)
    this.job?.abort.abort()
    this.setTyping(false)
  }

  wake(): void {
    const now = this.now
    if (this.state.nextImpulseAt !== null) this.state.nextImpulseAt = afterWake(this.state.nextImpulseAt, now, this.random)
    if (this.state.followupAt !== null && now - this.state.followupAt > WAKE_GRACE) this.state.followupAt = null
    if (this.state.withdrawalAt !== null && now - this.state.withdrawalAt > WAKE_GRACE) this.state.withdrawalAt = null
    if (this.state.pending && !this.state.pending.failed) this.expirePending()
    this.sync()
  }

  settingsChanged(): void {
    this.job?.abort.abort()
    this.setTyping(false)
    this.online()
    if (!this.state.greetingPending || !this.store.settings.proactive) this.state.nextImpulseAt = null
    if (this.store.settings.emotion !== 'realistic' && this.relation.block.active) repair(this.relation, this.now)
    if (this.store.settings.emotion === 'off') this.relation.hurt = 0
    if (this.state.pending?.failed) this.retry()
    else this.sync()
  }

  setVisible(visible: boolean): void {
    if (this.visible === visible) return
    this.visible = visible
    if (!visible) return
    const unread = this.store.messages.filter(message => message.role === 'assistant' && !message.readAt)
    if (unread.length) {
      this.absence = this.state.unreadInitiatives >= 3
      this.store.markRead(unread.map(message => message.id), this.now)
      if (!this.state.contactOnHold) trackSeen(this.relation, this.store.messages, this.now, this.random)
    }
    if (this.state.unreadInitiatives > 0) {
      this.state.unreadInitiatives = 0
      if (!this.state.greetingPending) this.state.nextImpulseAt = null
    }
    this.sync()
  }

  send(input: string): void {
    const text = input.trim().slice(0, MAX_MESSAGE)
    if (!text || !this.store.settings.onboarded) return
    const now = this.now
    if (this.job?.proactive) {
      this.job.abort.abort()
      this.setTyping(false)
    }
    const lastAssistant = this.store.messages.findLast(message => message.role === 'assistant')
    if (lastAssistant?.kind === 'thread') {
      const thread = this.state.threads.find(item => item.id === lastAssistant.threadId && item.status === 'open')
      if (thread) delete thread.dueAt
    }
    const gap = now - (lastAssistant?.ts ?? now)
    this.state.engagement = this.state.engagement * 0.8 + (gap < HOUR ? 0.9 : gap < DAY ? 0.65 : 0.46) * 0.2
    this.state.lastUserAt = now
    this.state.contactOnHold = explicitlyAskedForSpace(text)
    this.state.followupAt = null
    this.state.withdrawalAt = null
    this.relation.seenUnanswered = []
    this.state.greetingPending = false
    this.state.nextImpulseAt = null
    const message: Message = { id: randomUUID(), kind: 'user', role: 'user', text, ts: now }
    this.store.append(message)
    this.state.pendingIds.push(message.id)
    this.state.pending = { dueAt: now + (this.store.settings.simulateTyping ? readingDelay(text, this.random) : 1500), attempts: 0, firstFailureAt: null, failed: false }
    this.sync()
  }

  pause(value: boolean): void {
    if (value === this.state.paused) return
    this.state.paused = value
    if (value) {
      this.job?.abort.abort()
      this.setTyping(false)
      this.state.followupAt = null
      this.state.withdrawalAt = null
    } else {
      this.expirePending()
      this.resumed = Boolean(this.state.pendingIds.length)
      this.wake()
      return
    }
    this.sync()
  }

  mute(mode: 'one' | 'three' | 'tomorrow' | 'off'): void {
    const tomorrow = new Date(this.now)
    tomorrow.setHours(24, 0, 0, 0)
    this.state.muteUntil = mode === 'off' ? null : mode === 'tomorrow' ? +tomorrow : this.now + (mode === 'one' ? HOUR : 3 * HOUR)
    if (mode !== 'off' && this.job?.threadId) this.job.abort.abort()
    this.sync()
  }

  retry(): void {
    if (!this.state.pendingIds.length) return
    this.state.pending = { dueAt: this.now, attempts: 0, firstFailureAt: null, failed: false, assessedId: this.state.pending?.assessedId }
    this.sync()
  }

  reset(): void {
    this.job?.abort.abort()
    this.setTyping(false)
    this.state.relationship = newRelationship()
    this.state.memory = { facts: [], episodes: [] }
    this.state.threads = []
    this.state.blockedTopics = []
    this.state.engagement = 0.5
    this.state.energy = 0.5
    this.state.lastBlockedReplyAt = 0
    this.state.lastApologyAttemptAt = 0
    this.state.followupAt = null
    this.state.withdrawalAt = null
    this.state.nextImpulseAt = null
    this.sync()
  }

  forget(id: string): void {
    const memory = this.memories().find(item => item.id === id)
    if (memory) {
      this.job?.abort.abort()
      for (const thread of this.state.threads) {
        if (thread.sourceMessageId === memory.sourceMessageId || containsTopic(memory.text, thread.evidence) || containsTopic(thread.summary, memory.text)) finishThread(thread)
      }
    }
    this.state.memory.facts = this.state.memory.facts.filter(item => item.id !== id)
    this.state.memory.episodes = this.state.memory.episodes.filter(item => item.id !== id)
    this.relation.grievances = this.relation.grievances.filter(item => item.id !== id)
    this.sync()
  }

  private memories() { return [...this.state.memory.facts, ...this.state.memory.episodes] }

  editMemory(id: string, text: string): void {
    const item = this.memories().find(entry => entry.id === id)
    if (!item) return
    const revised = cleanText(text, 260, false)
    if (!revised) throw appError('invalidMemory')
    this.job?.abort.abort()
    item.text = revised
    item.confidence = null
    this.sync()
  }

  blockTopic(id: string, text: string): void {
    const item = this.memories().find(entry => entry.id === id)
    if (!item) return
    const topic = cleanText(text, 260, false)
    if (normalizeTopic(topic).length < 3) throw appError('invalidTopic')
    this.job?.abort.abort()
    const related = this.state.threads.filter(thread => thread.sourceMessageId === item.sourceMessageId || containsTopic(item.text, thread.evidence))
    const sourceMessageIds = [...new Set([item.sourceMessageId, ...related.map(thread => thread.sourceMessageId)])]
    this.state.blockedTopics = [...this.state.blockedTopics.filter(entry => entry.id !== id), { id, text: topic, sourceMessageIds }]
    for (const thread of related) finishThread(thread, 'dropped')
    this.sync()
  }

  unblockTopic(id: string): void {
    this.state.blockedTopics = this.state.blockedTopics.filter(entry => entry.id !== id)
    this.sync()
  }

  closeThread(id: string): void {
    const thread = this.state.threads.find(item => item.id === id)
    if (!thread) return
    if (this.job?.threadId === id) this.job.abort.abort()
    finishThread(thread)
    this.sync()
  }

  private expirePending(): void {
    const cutoff = this.now - DAY
    if (this.state.pendingIds.length) {
      const live = new Set(this.store.messages.filter(message => message.ts >= cutoff).map(message => message.id))
      this.state.pendingIds = this.state.pendingIds.filter(id => live.has(id))
    }
    if (!this.state.pendingIds.length) this.state.pending = null
  }

  private sync(): void {
    const now = this.now
    if (this.state.muteUntil !== null && this.state.muteUntil <= now) this.state.muteUntil = null
    maintainThreads(this.state.threads, this.state.blockedTopics, now)
    const blockedSources = new Set(this.state.blockedTopics.length ? this.store.messages.filter(message => isBlocked(this.state.blockedTopics, message.text, message.id)).map(message => message.id) : [])
    for (const thread of this.state.threads) if (blockedSources.has(thread.sourceMessageId)) finishThread(thread, 'dropped')
    for (const item of this.memories()) item.status = blockedSources.has(item.sourceMessageId) || isBlocked(this.state.blockedTopics, item.text, item.sourceMessageId) ? 'blocked' : 'active'
    if (this.state.relationAt > 0) decay(this.relation, now - this.state.relationAt)
    this.state.relationAt = now
    if (this.enabled && this.store.settings.proactive && !this.relation.block.active && !this.state.contactOnHold && this.state.nextImpulseAt === null) {
      if (this.state.greetingPending) this.state.nextImpulseAt = now + between(this.random, 30_000, 90_000)
      else this.scheduleInitiative(now)
    }
    this.state.timestamp = now
    this.store.saveState()
    this.effects.change()
    this.arm()
  }

  private scheduleInitiative(now: number): void {
    const state = this.state
    state.energy = nextEnergy(state.energy, this.random)
    this.relation.mood = Math.max(-1, Math.min(1, this.relation.mood * 0.8 + between(this.random, -0.18, 0.18)))
    const next = nextImpulse(now, this.store.settings.pace, state.energy, state.engagement, this.relation.hurt, this.random)
    const limit = initiativeNotBefore(state.lastInitiativeAt, state.unreadInitiatives, this.seenSilence(), this.relation)
    state.nextImpulseAt = Math.max(next, limit < Infinity && limit > next ? limit + between(this.random, 15, 65) * MINUTE : next)
  }

  private seenSilence(): boolean { return this.relation.seenUnanswered.some(entry => entry.recorded) }

  private threadDue(thread: PendingThread): number {
    const state = this.state
    if (!this.store.settings.proactive || thread.status !== 'open' || state.pending || state.contactOnHold || this.relation.block.active || this.seenSilence() || state.unreadInitiatives >= 3) return Infinity
    return Math.max(thread.dueAt ?? Infinity, state.muteUntil ?? 0, state.lastUserAt + INITIATIVE_GAP,
      (this.store.messages.at(-1)?.ts ?? 0) + INITIATIVE_GAP,
      initiativeNotBefore(state.lastInitiativeAt, state.unreadInitiatives, false, this.relation))
  }

  private arm(): void {
    clearTimeout(this.timer)
    if (!this.running) return
    const deadlines = [this.state.muteUntil ?? Infinity]
    for (const thread of this.state.threads) if (thread.status === 'open') deadlines.push(thread.createdAt + THREAD_LIFETIME)
    if (!this.job && this.enabled) {
      if (this.state.pending && !this.state.pending.failed) deadlines.push(this.state.pending.dueAt)
      if (!this.state.pending && this.store.settings.proactive && !this.relation.block.active && !this.state.contactOnHold) {
        const afterUser = this.state.lastUserAt + 2 * MINUTE
        deadlines.push(Math.max(afterUser, this.state.nextImpulseAt ?? Infinity), Math.max(afterUser, this.state.followupAt ?? Infinity),
          Math.max(afterUser, this.state.withdrawalAt ?? Infinity), ...this.relation.seenUnanswered.map(entry => Math.max(afterUser, entry.dueAt ?? Infinity)))
        for (const thread of this.state.threads) deadlines.push(this.threadDue(thread))
      }
    }
    const next = Math.min(...deadlines)
    if (Number.isFinite(next)) this.timer = setTimeout(() => this.tick(), Math.max(1, Math.min(2_147_483_647, this.clock.delay(next - this.now))))
  }

  private tick(): void {
    maintainThreads(this.state.threads, this.state.blockedTopics, this.now)
    if (this.job || !this.enabled) { this.sync(); return }
    const now = this.now
    if (this.state.pending) {
      const firstFailure = this.state.pending.firstFailureAt
      if (firstFailure !== null && now >= firstFailure + 30 * MINUTE) {
        this.state.pending.failed = true
        this.offline = true
        this.sync()
      } else if (!this.state.pending.failed && this.state.pending.dueAt <= now) this.run(false, signal => this.respond(signal))
      else this.sync()
      return
    }
    if (!this.store.settings.proactive || this.relation.block.active || this.state.contactOnHold || now < this.state.lastUserAt + 2 * MINUTE) { this.sync(); return }
    const seen = this.relation.seenUnanswered.filter(entry => entry.dueAt !== null && entry.dueAt <= now)
    const freshest = seen.at(-1)
    if (freshest) {
      const expired = now - (freshest.dueAt ?? now) > WAKE_GRACE
      const canNudge = seen.map(entry => evaluateSeen(this.relation, entry, now, this.random)).at(-1)
      if (expired || !canNudge || this.relation.block.active || this.store.messages.at(-1)?.exchangeId !== freshest.exchangeId || this.state.unreadInitiatives >= 3) { this.sync(); return }
      this.run(true, async signal => {
        const delivered = await this.proactive('nudge', signal, freshest.exchangeId)
        if (delivered && !signal.aborted) nudgeDelivered(freshest)
      })
      return
    }
    if (this.state.withdrawalAt !== null && this.state.withdrawalAt <= now) {
      const due = this.state.withdrawalAt
      this.state.withdrawalAt = null
      if (now - due <= WAKE_GRACE) this.run(true, signal => this.proactive('withdrawal', signal))
      else this.sync()
      return
    }
    if (this.state.followupAt !== null && this.state.followupAt <= now) {
      const due = this.state.followupAt
      this.state.followupAt = null
      if (now - due <= WAKE_GRACE && !this.seenSilence() && this.state.unreadInitiatives < 3) {
        this.run(true, signal => this.proactive('followup', signal, this.store.messages.at(-1)?.exchangeId))
      } else this.sync()
      return
    }
    const thread = this.state.threads.filter(item => this.threadDue(item) <= now)
      .sort((left, right) => left.dueAt! - right.dueAt!)[0]
    if (thread) {
      this.run(true, signal => this.askThread(thread, signal), thread.id)
      return
    }
    const due = this.state.nextImpulseAt
    if (due === null || due > now) { this.sync(); return }
    const limit = initiativeNotBefore(this.state.lastInitiativeAt, this.state.unreadInitiatives, this.seenSilence(), this.relation)
    if (limit > now) {
      this.state.nextImpulseAt = limit + between(this.random, 15, 65) * MINUTE
      this.sync()
      return
    }
    if (now - due > WAKE_GRACE || (this.store.messages.at(-1)?.ts ?? 0) + INITIATIVE_GAP > now) {
      this.state.nextImpulseAt = null
      this.sync()
      return
    }
    const kind = this.state.greetingPending ? 'opening' : 'initiative'
    this.state.nextImpulseAt = null
    this.run(true, signal => this.proactive(kind, signal))
  }

  private run<T>(proactive: boolean, task: (signal: AbortSignal) => Promise<T>, threadId?: string): void {
    const abort = new AbortController()
    this.job = { abort, proactive, threadId }
    this.sync()
    void task(abort.signal).catch(() => { if (!abort.signal.aborted) this.effects.error() }).finally(() => {
      this.job = undefined
      this.setTyping(false)
      if (this.running) this.sync()
    })
  }

  private request(intent: Intent, signal: AbortSignal, note?: string, history = this.store.messages, sources: Message[] = [], thread?: PendingThread): Promise<Draft> {
    return this.effects.draft(buildPrompt(intent, this.store.settings, this.state, history, this.now, note, sources, thread), signal)
  }

  private async askThread(thread: PendingThread, signal: AbortSignal): Promise<void> {
    const kind = thread.askedAt === undefined ? 'thread' : 'thread-followup'
    let draft: Draft
    try { draft = await this.request(kind, signal, undefined, this.store.messages, [], thread) } catch (error) {
      if (!signal.aborted) { this.fail(error); thread.dueAt = this.now + HOUR }
      return
    }
    if (signal.aborted || this.threadDue(thread) > this.now) return
    this.online()
    const topics = [...this.state.blockedTopics, ...deferredTopics(this.state.threads, this.now, thread)]
    const text = draft.send ? draft.messages.find(line => !isBlocked(topics, line)) : undefined
    if (!text) { finishThread(thread, kind === 'thread' ? 'dropped' : 'closed'); return }
    await this.deliver([text], kind, undefined, signal, () => {
      this.state.lastInitiativeAt = this.now
      if (kind === 'thread-followup') finishThread(thread)
      else { thread.askedAt = this.now; thread.dueAt = this.now + DAY }
    }, undefined, false, thread)
  }

  private async proactive(kind: Exclude<Kind, 'user' | 'reply'>, signal: AbortSignal, exchange?: string, note?: string): Promise<boolean> {
    const opening = kind === 'opening' || kind === 'initiative'
    if (opening) {
      this.state.greetingPending = false
      this.scheduleInitiative(this.now)
    }
    const burst = kind === 'initiative' && !this.seenSilence() && this.state.unreadInitiatives < 2 && this.random() < 0.2
    const context = [note, this.absence ? 'Pick up naturally without remarking on the break.' : '',
      burst ? 'A second bubble is fine if it adds a genuinely separate thought.' : '']
      .filter(Boolean).join(' ')
    let draft: Draft
    try { draft = await this.request(kind, signal, context) } catch (error) {
      if (!signal.aborted) {
        this.fail(error)
        const retryAt = this.now + between(this.random, 15, 45) * MINUTE
        this.state.nextImpulseAt = kind === 'opening' || kind === 'initiative' ? retryAt : Math.max(retryAt, this.state.nextImpulseAt ?? 0)
        if (kind === 'opening') this.state.greetingPending = true
      }
      return false
    }
    if (signal.aborted) return false
    this.online()
    if ((!draft.send && kind !== 'opening') || this.relation.block.active || this.state.contactOnHold) return false
    const topics = [...this.state.blockedTopics, ...deferredTopics(this.state.threads, this.now)]
    const lines = (draft.send ? draft.messages : [this.store.settings.language === 'es' ? 'Hola :)' : 'Hey :)']).filter(line => !isBlocked(topics, line))
    const count = await this.deliver(lines.slice(0, burst ? 2 : 1), kind, exchange, signal, () => {
      this.absence = false
      if (opening) {
        this.state.lastInitiativeAt = this.now
        if (this.state.unreadInitiatives >= 3) this.state.engagement *= 0.93
        this.scheduleInitiative(this.now)
      }
    }, undefined, burst)
    return count > 0
  }

  private async respond(signal: AbortSignal): Promise<void> {
    const pending = this.state.pending
    if (!pending) return
    const ids = new Set(this.state.pendingIds)
    const batch = this.store.messages.filter(message => ids.has(message.id))
    const latest = batch.at(-1)
    if (!latest) { this.state.pending = null; return }
    const history = this.store.messages.slice(0, this.store.messages.indexOf(latest) + 1)
    const sources = filteredHistory(history, this.state.blockedTopics, threadHistory(this.state.threads, this.state.blockedTopics, history))
      .slice(-40).filter(message => ids.has(message.id))
    const unread = batch.filter(message => !message.readAt)
    this.store.markRead(unread.map(message => message.id), this.now)
    for (const message of unread) applyUser(this.relation, message.text, this.store.settings.emotion, this.now)
    this.sync()
    const local = signals(latest.text)
    const timedRepair = canTimeRepair(this.relation, latest.text, this.now)
    const apology = local.apology && (this.relation.block.active || this.relation.hurt >= 0.25)
    const wasBlocked = this.relation.block.active
    let intent: Intent = 'reply'
    let fixedRepair = false
    if (timedRepair) { repair(this.relation, this.now); fixedRepair = true }
    else if (apology && (!this.state.lastApologyAttemptAt || this.now - this.state.lastApologyAttemptAt >= 10 * MINUTE)) {
      intent = 'apology'
      this.state.lastApologyAttemptAt = this.now
      this.sync()
    } else if (wasBlocked) {
      if (local.hostile || !mayReplyBlocked(this.relation, this.state.lastBlockedReplyAt, this.now)) { this.finish(ids); return }
      intent = 'blocked'
      this.state.lastBlockedReplyAt = this.now
      this.sync()
    }
    let draft: Draft
    const stale = this.resumed || this.absence
    try { draft = await this.request(intent, signal, stale ? 'The conversation is resuming. Respond to what was said; do not invent a reason for the gap.' : undefined, history, sources) } catch (error) {
      if (signal.aborted) return
      this.fail(error)
      if (intent === 'apology' && local.apology) repair(this.relation, this.now)
      if (intent === 'blocked') { this.finish(ids); return }
      if (this.state.pending !== pending) return
      pending.attempts++
      pending.firstFailureAt ??= this.now
      const deadline = pending.firstFailureAt + 30 * MINUTE
      pending.failed = this.now >= deadline
      pending.dueAt = Math.min(deadline, this.now + between(this.random, 0.8, 1.2) * Math.min(10, 2 ** (pending.attempts - 1)) * MINUTE)
      return
    }
    if (signal.aborted) return
    this.online()
    this.resumed = false
    this.absence = false
    if (intent === 'apology' && draft.sentiment === 'apologetic') { repair(this.relation, this.now); fixedRepair = true }
    if (intent === 'apology' && wasBlocked && !fixedRepair) { this.finish(ids); return }
    if (intent === 'reply' && !fixedRepair && pending.assessedId !== latest.id) {
      applyAssessment(this.relation, latest.text, this.store.settings.emotion, this.now, draft.sentiment, draft.delta)
      pending.assessedId = latest.id
      this.sync()
    }
    if (intent !== 'blocked' && this.relation.block.active) { this.finish(ids); return }
    if (intent === 'reply' && draft.withdraw && this.relation.hurt > 0.3 && !this.state.contactOnHold) {
      event(this.relation, 'withdrawal', this.now)
      recordThreads(this.state.threads, { ...draft, openThreads: [] }, sources, this.state.blockedTopics, this.now, this.random)
      if (this.random() < 0.55) this.state.withdrawalAt = this.now + between(this.random, 10 * MINUTE, 6 * HOUR)
      this.finish(ids)
      return
    }
    const fallback = chatLanguage(latest.text, this.store.settings.language) === 'es' ? 'No sé bien qué decir.' : 'I’m not quite sure what to say.'
    const safeLines = draft.send ? draft.messages.filter(line => !isBlocked(this.state.blockedTopics, line)) : []
    if (!safeLines.length && isBlocked(this.state.blockedTopics, fallback)) { this.finish(ids); return }
    const lines = safeLines.length ? safeLines : [fallback]
    await this.deliver(bubbles(lines, phase(this.relation)), 'reply', undefined, signal, () => {
      if (intent !== 'blocked') {
        remember(this.state.memory, draft, sources, this.now, this.state.blockedTopics)
        recordThreads(this.state.threads, this.state.contactOnHold ? { ...draft, openThreads: [] } : draft, sources, this.state.blockedTopics, this.now, this.random)
      }
      this.finish(ids)
      if (!this.state.pending && !this.state.contactOnHold && !this.relation.block.active && this.visible && this.relation.affection >= 0.55 && this.random() < 0.1) {
        this.state.followupAt = this.now + between(this.random, 1, 10) * MINUTE
      }
    }, latest.id)
  }

  private finish(ids: Set<string>): void {
    this.state.pendingIds = this.state.pendingIds.filter(id => !ids.has(id))
    if (!this.state.pendingIds.length) this.state.pending = null
  }

  private async deliver(lines: string[], kind: Exclude<Kind, 'user'>, exchange: string | undefined, signal: AbortSignal, onFirst: () => void, replyTo?: string, burst = false, thread?: PendingThread): Promise<number> {
    const exchangeId = exchange ?? `${kind === 'opening' ? 'initiative' : kind}:${randomUUID()}`
    let count = 0
    for (const [index, text] of lines.entries()) {
      if (signal.aborted) break
      if (!this.relation.block.active && this.store.settings.simulateTyping) {
        const delay = index ? between(this.random, burst ? 20 : 1.5, burst ? 90 : 5) * 1000 : typingDelay(text, phase(this.relation), this.random)
        const quiet = index && burst ? Math.max(0, delay - 3200) : 0
        if (quiet && !await this.wait(quiet, signal)) break
        this.setTyping(this.visible || kind === 'reply')
        if (!await this.wait(delay - quiet, signal)) break
      }
      if (thread && (this.threadDue(thread) > this.now || this.now >= thread.createdAt + THREAD_LIFETIME)) break
      const message: Message = { id: randomUUID(), role: 'assistant', text, ts: this.now, kind, exchangeId, replyTo, threadId: thread?.id }
      if (this.visible) message.readAt = message.ts
      this.store.append(message)
      if (!this.visible && (kind === 'opening' || kind === 'initiative' || thread)) this.state.unreadInitiatives++
      if (!index) onFirst()
      if (this.visible && !this.state.pending && !this.state.contactOnHold) trackSeen(this.relation, this.store.messages, this.now, this.random)
      this.setTyping(false)
      this.sync()
      this.effects.delivered(message, !index)
      count++
    }
    return count
  }

  private fail(error?: unknown): void {
    this.offline = true
    this.interrupted = interruptionReason(error)
  }

  private online(): void {
    this.offline = false
    this.interrupted = null
  }

  private setTyping(value: boolean): void {
    if (this.typing === value) return
    this.typing = value
    this.effects.change()
  }

  private wait(delay: number, signal: AbortSignal): Promise<boolean> {
    if (signal.aborted) return Promise.resolve(false)
    return new Promise(resolve => {
      const cancel = () => { clearTimeout(timer); resolve(false) }
      const timer = setTimeout(() => { signal.removeEventListener('abort', cancel); resolve(true) }, Math.max(1, this.clock.delay(delay)))
      signal.addEventListener('abort', cancel, { once: true })
    })
  }
}
