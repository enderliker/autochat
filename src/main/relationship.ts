import { randomUUID } from 'node:crypto'
import { DAY, HOUR, type EmotionalMode, type Phase, type RelationEvent, type Relationship } from '../shared/types'
import { clamp } from './time'

export const newRelationship = (): Relationship => ({
  affection: 0.5, trust: 0.5, hurt: 0, mood: 0, block: { active: false }, events: [], seenUnanswered: [], grievances: [],
})

export function phase(relation: Relationship): Phase {
  if (relation.block.active) return 'blocked'
  if (relation.hurt >= 0.5) return 'distant'
  if (relation.hurt >= 0.25) return 'cool'
  return 'warm'
}

export function event(relation: Relationship, kind: RelationEvent['kind'], ts: number): void {
  relation.events.push({ kind, ts })
  relation.events = relation.events.slice(-200)
}

const normalize = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
export function signals(text: string) {
  const plain = normalize(text)
  const hostile = /\b(?:fuck you|shut up|idiot(?:a)?s?|imbecil(?:es)?|estupid[oa]s?|inutil(?:es)?|hij[oa] de puta|vete a la mierda|callate|das asco|te odio|piece of shit)\b/u.test(plain)
  const apology = !hostile && /\b(?:perdon(?:a|ame)?|lo siento|me pase|disculpa(?:me)?|i(?:'m| am) sorry|my apologies)\b/u.test(plain)
    && !/\b(?:no (?:te pido |lo siento|me disculpo)|not sorry|perdon (?:pero|si)|lo siento si)\b/u.test(plain)
  const thanks = /\b(?:gracias|thank you|thanks|te agradezco)\b/u.test(plain)
  const terse = /^(?:ok(?:ay)?|dejame(?: en paz)?|whatever)[.! ]*$/u.test(plain)
  const shouting = plain.length > 12 && /[A-ZÁÉÍÓÚÑ]/u.test(text) && text === text.toUpperCase()
  const honest = !hostile && !terse && !shouting && (apology || plain.trim().split(/\s+/).length >= 3)
  return { hostile, apology, thanks, terse, shouting, honest }
}

export type Delta = Partial<Pick<Relationship, 'affection' | 'trust' | 'hurt'>>
export type Sentiment = 'hostile' | 'apologetic' | 'warm' | 'cold' | 'neutral'

export function applyUser(relation: Relationship, text: string, mode: EmotionalMode, now: number, sentiment?: Sentiment, delta?: Delta): void {
  const local = signals(text)
  const strength = mode === 'off' ? 0 : mode === 'soft' ? 0.5 : 1
  if (local.hostile || (sentiment === 'hostile' && !local.apology)) {
    if (strength > 0) {
      event(relation, 'hostile', now)
      relation.grievances.push({ id: randomUUID(), ts: now, summary: 'Un intercambio hostil', intensity: local.hostile ? 0.15 : 0.08, resolved: false })
      relation.grievances = relation.grievances.slice(-40)
    }
  }
  relation.affection = clamp(relation.affection + strength * clamp((delta?.affection ?? 0) + (local.hostile ? -0.09 : local.thanks ? 0.045 : 0), -0.1, 0.1))
  relation.trust = clamp(relation.trust + strength * clamp((delta?.trust ?? 0) + (local.hostile ? -0.07 : local.thanks ? 0.03 : 0), -0.1, 0.1))
  relation.hurt = clamp(relation.hurt + strength * clamp((delta?.hurt ?? 0) + (local.hostile ? 0.15 : local.shouting || local.terse ? 0.025 : 0), -0.1, 0.15))
  relation.mood = clamp(relation.mood * 0.72 + (local.hostile ? -0.22 : local.thanks ? 0.12 : 0), -1, 1)
  checkBlock(relation, mode, now)
}

export function applyAssessment(relation: Relationship, text: string, mode: EmotionalMode, now: number, sentiment?: Sentiment, delta?: Delta): void {
  if (mode === 'off') return
  const local = signals(text)
  const strength = mode === 'soft' ? 0.5 : 1
  const base = { affection: local.hostile ? -0.09 : local.thanks ? 0.045 : 0, trust: local.hostile ? -0.07 : local.thanks ? 0.03 : 0,
    hurt: local.hostile ? 0.15 : local.shouting || local.terse ? 0.025 : 0 }
  for (const key of ['affection', 'trust', 'hurt'] as const) {
    const limit = key === 'hurt' ? 0.15 : 0.1
    const inferred = key === 'hurt' && sentiment === 'hostile' && !local.apology && !local.hostile ? 0.08 : 0
    relation[key] = clamp(relation[key] + strength * (clamp(base[key] + (delta?.[key] ?? 0) + inferred, -0.1, limit) - base[key]))
  }
  if (!local.hostile && !local.apology && sentiment === 'hostile') {
    event(relation, 'hostile', now)
    relation.grievances.push({ id: randomUUID(), ts: now, summary: 'Un intercambio que sonó hostil', intensity: 0.08, resolved: false })
    relation.grievances = relation.grievances.slice(-40)
  }
  checkBlock(relation, mode, now)
}

export function checkBlock(relation: Relationship, mode: EmotionalMode, now: number): void {
  if (mode !== 'realistic' || relation.block.active) return
  const hostile = relation.grievances.filter(entry => !entry.resolved && now - entry.ts <= 7 * DAY).length
  const silence = relation.seenUnanswered.filter(entry => entry.recorded && entry.exchangeId.startsWith('initiative:')).length >= 3
  if ((hostile >= 2 && relation.hurt > 0.8) || silence) {
    relation.block = { active: true, since: now, reason: silence ? 'Varios mensajes vistos sin respuesta' : 'Hostilidad repetida' }
    event(relation, 'blocked', now)
  }
}

export function repair(relation: Relationship, now: number): void {
  relation.hurt = clamp(relation.hurt - 0.4)
  relation.block = { active: false }
  relation.grievances.forEach(entry => { entry.resolved = true })
  relation.seenUnanswered = []
  event(relation, 'repaired', now)
}

export function canTimeRepair(relation: Relationship, text: string, now: number): boolean {
  return relation.block.active && now - (relation.block.since ?? now) >= (3 * DAY + (relation.block.since ?? 0) % (2 * DAY)) && signals(text).honest
}

export function decay(relation: Relationship, elapsed: number): void {
  relation.hurt *= 0.98 ** (Math.max(0, elapsed) / DAY)
}

export const mayReplyBlocked = (relation: Relationship, lastReply: number, now: number): boolean =>
  now - (relation.block.since ?? now) >= 12 * HOUR && (!lastReply || now - lastReply >= DAY)
