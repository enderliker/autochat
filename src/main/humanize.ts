import type { Phase } from '../shared/types'
import { between, clamp } from './time'

export const readingDelay = (random: () => number) => between(random, 1000, 15_000)
export function typingDelay(text: string, phase: Phase, random: () => number): number {
  if (random() < 0.2) return between(random, 30_000, 90_000)
  return clamp(text.length / 14 * 1000 * between(random, 0.78, 1.25) * (phase === 'distant' ? 1.35 : 1), 1500, 12_000)
}

export function bubbles(messages: string[], phase: Phase): string[] {
  if (phase === 'blocked' || phase === 'distant') return messages.slice(0, 1)
  if (messages.length !== 1 || messages[0].length < 105) return messages.slice(0, 3)
  const text = messages[0]
  const middle = /[.!?…]\s+/gu
  const split = [...text.matchAll(middle)].find(match => match.index > text.length * 0.3 && match.index < text.length * 0.72)
  const offset = split ? split.index + 1 : 0
  return offset ? [text.slice(0, offset), text.slice(offset).trim()] : messages
}
