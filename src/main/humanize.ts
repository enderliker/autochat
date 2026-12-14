import type { Language, Phase } from '../shared/types'
import { between, clamp } from './time'

export const readingDelay = (text: string, random: () => number) => clamp(text.length * 23 + between(random, 800, 4200), 1000, 12_000)
export function typingDelay(text: string, phase: Phase, random: () => number): number {
  const writing = text.length / between(random, 11, 24) * 1000
  const hesitation = phase === 'distant' ? between(random, 900, 2400) : between(random, 350, 1100)
  return clamp(writing + hesitation, 1000, 18_000)
}

const languageWords = {
  es: new Set('hola gracias tengo puedes puedo quiero quiero necesito buenas estoy esta estan como que tambien claro manana ayer hoy donde cuando porque pero para con muy mucho una verdad jaja'.split(' ')),
  en: new Set('hello thanks thank hey what please you the im ive want need can could would this that with because but today tomorrow how where are is do dont not really lol'.split(' ')),
}

export function chatLanguage(text: string, fallback: Language): Language {
  const normalized = text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
  const words = normalized.match(/[\p{L}]+/gu) ?? []
  const score = (language: Language) => words.filter(word => languageWords[language].has(word)).length
    + (language === 'es' && /[¿¡]/u.test(text) ? 2 : 0)
  const spanish = score('es')
  const english = score('en')
  if (spanish > english) return 'es'
  if (english > spanish) return 'en'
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
