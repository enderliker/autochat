import { HOUR, MINUTE, type Relationship } from '../shared/types'
import { between, clamp } from './time'

export const WAKE_GRACE = 2 * HOUR
export const INITIATIVE_GAP = 8 * MINUTE
const weights = [0.06, 0.04, 0.02, 0.02, 0.03, 0.08, 0.35, 0.5, 0.66, 0.84, 0.9, 0.9,
  0.79, 0.73, 0.7, 0.7, 0.75, 0.87, 0.96, 1, 1, 0.9, 0.64, 0.54]
const meanWeight = weights.reduce((sum, weight) => sum + weight, 0) / weights.length

export function randomFrom(state: { seed: number }): () => number {
  return () => {
    state.seed = (Math.imul(1664525, state.seed) + 1013904223) >>> 0
    return state.seed / 2 ** 32
  }
}

export function nextImpulse(start: number, pace: number, energy: number, engagement: number, hurt: number, random: () => number): number {
  const rate = pace / 1440 * (0.65 + 0.7 * engagement) * (1 - 0.85 * hurt) * (0.65 + 0.7 * energy)
  const maximum = start + 36 * HOUR
  for (let candidate = start + INITIATIVE_GAP; candidate < maximum; candidate += MINUTE) {
    if (random() < rate * weights[new Date(candidate).getHours()] / meanWeight) {
      return Math.min(maximum, Math.max(start + INITIATIVE_GAP, candidate + between(random, -10, 10) * MINUTE))
    }
  }
  const fallback = new Date(maximum)
  if (fallback.getHours() < 7) fallback.setHours(7, Math.floor(random() * 60), 0, 0)
  return +fallback
}

export function afterWake(dueAt: number, now: number, random: () => number): number | null {
  if (dueAt >= now) return dueAt
  return now - dueAt > WAKE_GRACE ? null : now + between(random, 15_000, 90_000)
}

export function initiativeNotBefore(lastInitiativeAt: number, unread: number, silence: boolean, relation: Relationship): number {
  if (relation.block.active) return Infinity
  return lastInitiativeAt + (unread >= 3 || silence ? 24 * HOUR : INITIATIVE_GAP)
}

export function nextEnergy(current: number, random: () => number): number {
  return clamp(current + (0.55 - current) * 0.2 + between(random, -0.16, 0.16))
}
