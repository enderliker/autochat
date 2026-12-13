import type { Language, Phase } from '../shared/types'
import { between, clamp } from './time'

export const readingDelay = (text: string, random: () => number) => clamp(text.length * 23 + between(random, 800, 4200), 1000, 12_000)
export function typingDelay(text: string, phase: Phase, random: () => number): number {
  const writing = text.length / between(random, 11, 24) * 1000
  const hesitation = phase === 'distant' ? between(random, 900, 2400) : between(random, 350, 1100)
  return clamp(writing + hesitation, 1000, 18_000)
}

export function chatLanguage(text: string, fallback: Language): Language {
  if (/[¿¡ñ]/iu.test(text) || /\b(?:hola|gracias|tengo|puedes|quiero|buenas|estoy|cómo|qué|también|claro)\b/iu.test(text)) return 'es'
  if (/\b(?:hello|thanks|thank|hey|what|please|you|the|i'm|i’ve)\b/iu.test(text)) return 'en'
  return fallback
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
