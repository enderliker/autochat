import { randomUUID } from 'node:crypto'
import { DAY, type BlockedTopic, type Message, type Thread } from '../shared/types'
import type { Draft } from './parser'
import { between } from './time'
import { containsTopic, isBlocked, normalizeTopic } from './topics'

export const THREAD_LIFETIME = 21 * DAY
export type PendingThread = Thread & { evidence: string; askedAt?: number }

export function deferredTopics(threads: PendingThread[], now: number, target?: PendingThread): BlockedTopic[] {
  return threads.filter(thread => thread !== target && now < thread.createdAt + THREAD_LIFETIME &&
    (!target || (normalizeTopic(thread.evidence) !== normalizeTopic(target.evidence) && thread.sourceMessageId !== target.sourceMessageId)))
    .map(thread => ({ id: thread.id, text: thread.evidence, sourceMessageIds: [thread.sourceMessageId] }))
}

export function finishThread(thread: PendingThread, status: 'closed' | 'dropped' = 'closed'): void {
  if (thread.status !== 'open') return
  thread.status = status
  delete thread.dueAt
}

export function threadBlocked(thread: PendingThread, topics: BlockedTopic[]): boolean {
  return isBlocked(topics, thread.summary, thread.sourceMessageId) || isBlocked(topics, thread.evidence)
}

export function threadHistory(threads: PendingThread[], topics: BlockedTopic[], messages: Message[]): Set<string> {
  const privateSources = new Set(messages.filter(message => isBlocked(topics, message.text, message.id)).map(message => message.id))
  return new Set(threads.filter(thread => threadBlocked(thread, topics) || privateSources.has(thread.sourceMessageId)).map(thread => thread.id))
}

export function maintainThreads(threads: PendingThread[], topics: BlockedTopic[], now: number): void {
  for (const thread of threads) {
    if (now >= thread.createdAt + THREAD_LIFETIME || threadBlocked(thread, topics)) finishThread(thread, 'dropped')
  }
}

export function recordThreads(threads: PendingThread[], draft: Draft, sources: Message[], topics: BlockedTopic[], now: number, random: () => number): void {
  if (!sources.length) return
  for (const thread of threads) if (draft.closeThreads.includes(thread.id)) finishThread(thread)
  let open = threads.filter(thread => thread.status === 'open').length
  for (const proposal of draft.openThreads) {
    if (open >= 5) break
    const source = sources.find(message => message.id === proposal.sourceMessageId && message.role === 'user')
    const evidence = normalizeTopic(proposal.evidence)
    if (!source || !containsTopic(source.text.slice(0, 1600), evidence) ||
      !evidence.split(' ').some(word => word.length >= 3 && containsTopic(proposal.summary, word))) continue
    const thread: PendingThread = { ...proposal, id: randomUUID(), status: 'open', createdAt: now, dueAt: now + Math.round(between(random, 1, 5) * DAY) }
    if (threadBlocked(thread, topics) || isBlocked(topics, source.text, source.id) || threads.some(existing =>
      now < existing.createdAt + THREAD_LIFETIME && (normalizeTopic(existing.summary) === normalizeTopic(thread.summary) || normalizeTopic(existing.evidence) === normalizeTopic(thread.evidence)))) continue
    threads.push(thread)
    open++
  }
}
