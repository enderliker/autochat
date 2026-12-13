import { HOUR, type Message, type Relationship, type SeenEntry } from '../shared/types'
import { event } from './relationship'
import { between } from './time'

export function trackSeen(relation: Relationship, messages: Message[], now: number, random: () => number): void {
  const last = messages.at(-1)
  if (last?.role !== 'assistant' || !last.exchangeId || last.threadId || relation.block.active) return
  if (relation.seenUnanswered.some(entry => entry.exchangeId === last.exchangeId)) return
  relation.seenUnanswered.push({ exchangeId: last.exchangeId, seenAt: now, dueAt: now + between(random, 4, 20) * HOUR, nudges: 0, recorded: false })
  relation.seenUnanswered = relation.seenUnanswered.slice(-40)
}

export function evaluateSeen(relation: Relationship, entry: SeenEntry, now: number, random: () => number): boolean {
  const first = !entry.recorded && entry.nudges === 0
  if (!entry.recorded) {
    entry.recorded = true
    event(relation, 'seen_unanswered', now)
  }
  entry.dueAt = null
  return first && !relation.block.active && random() < 0.25
}

export function nudgeDelivered(entry: SeenEntry): void {
  entry.nudges++
}
