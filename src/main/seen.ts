import { HOUR, type EmotionalMode, type Message, type Relationship, type SeenEntry } from '../shared/types'
import { checkBlock, event } from './relationship'
import { between, clamp } from './time'

export function trackSeen(relation: Relationship, messages: Message[], now: number, random: () => number): void {
  const last = messages.at(-1)
  if (last?.role !== 'assistant' || !last.exchangeId || last.threadId || relation.block.active) return
  if (relation.seenUnanswered.some(entry => entry.exchangeId === last.exchangeId)) return
  relation.seenUnanswered.push({ exchangeId: last.exchangeId, seenAt: now, dueAt: now + between(random, 4, 20) * HOUR, nudges: 0, recorded: false })
  relation.seenUnanswered = relation.seenUnanswered.slice(-40)
}

export function evaluateSeen(relation: Relationship, entry: SeenEntry, mode: EmotionalMode, now: number, random: () => number): boolean {
  if (!entry.recorded) {
    entry.recorded = true
    event(relation, 'seen_unanswered', now)
    const strength = mode === 'off' ? 0 : mode === 'soft' ? 0.5 : 1
    relation.hurt = clamp(relation.hurt + between(random, 0.04, 0.12) * strength)
    checkBlock(relation, mode, now)
  }
  entry.dueAt = null
  return !relation.block.active && entry.nudges < 2 && random() < (relation.affection >= 0.5 ? 0.6 : 0.25)
}

export function nudgeDelivered(entry: SeenEntry, now: number, random: () => number): void {
  entry.nudges++
  if (entry.nudges < 2) entry.dueAt = now + between(random, 8, 20) * HOUR
}
