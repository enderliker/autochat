import { clamp } from './time'
import type { Delta, Sentiment } from './relationship'

export type Recollection = { text: string; sourceMessageId?: string; confidence: number | null }
export type Draft = {
  send: boolean
  messages: string[]
  sentiment?: Sentiment
  delta?: Delta
  facts: Recollection[]
  episode?: Recollection
  withdraw: boolean
  openThreads: { summary: string; sourceMessageId: string; evidence: string }[]
  closeThreads: string[]
}

const empty = (): Draft => ({ send: false, messages: [], facts: [], withdraw: false, openThreads: [], closeThreads: [] })
const sentiments: Sentiment[] = ['hostile', 'apologetic', 'warm', 'cold', 'neutral']
const unsafe = /\b(?:imb[eé]cil|est[uú]pid[oa]|idiota|hij[oa] de puta|vete a la mierda|fuck you|te (?:voy a matar|matar[eé])|kill yourself|suic[ií]date|m[aá]tate|me (?:voy a matar|har[eé] da[nñ]o)|si (?:me quisieras|te importara|no me respondes|me abandonas)|(?:me debes|me tienes que dar) (?:una respuesta|atenci[oó]n)|solo me tienes a m[ií]|no necesitas a nadie m[aá]s|don.t leave me or|if you (?:really loved|cared about) me|you owe me (?:a reply|your attention))\b/iu

export function cleanText(value: unknown, max: number, checkTone = true): string {
  if (typeof value !== 'string') return ''
  const text = value.replace(/<[^>]*>/gu, '').replace(/[\p{Cc}\p{Cf}]/gu, ' ').replace(/\s+/gu, ' ').trim()
    .replace(/(?:\bfile:\/\/|(?:^|[\s(])\/(?:home|tmp|etc|var|usr|root|mnt|run|opt)\/|\b[A-Z]:\\)[^\s)]+/giu, ' ').trim()
    .replace(/^(?:[-*#]+|\d+\.)\s+/u, '').replace(/[*_`]+/gu, '')
  if (checkTone && unsafe.test(text)) return ''
  return [...text].slice(0, max).join('')
}

function objectFrom(text: string): Record<string, unknown> | undefined {
  for (let start = text.indexOf('{'); start >= 0; start = text.indexOf('{', start + 1)) {
    let level = 0, quoted = false, escaped = false
    for (let index = start; index < text.length; index++) {
      const char = text[index]
      if (quoted) {
        if (escaped) escaped = false
        else if (char === '\\') escaped = true
        else if (char === '"') quoted = false
      } else if (char === '"') quoted = true
      else if (char === '{') level++
      else if (char === '}' && --level === 0) {
        try { return JSON.parse(text.slice(start, index + 1)) as Record<string, unknown> } catch { break }
      }
    }
  }
}

export function parseDraft(raw: string, redact = (text: string) => text): Draft {
  const text = raw.slice(0, 12_000).trim()
  const object = objectFrom(text)
  const clean = (value: unknown, max: number, checkTone = true) => cleanText(typeof value === 'string' ? redact(value) : value, max, checkTone)
  const id = (value: unknown) => typeof value === 'string' && /^[\w-]{1,80}$/u.test(value) ? value : ''
  if (!object) {
    const lines = /^[\[{]|```|^\s*"(?:send|messages)"/u.test(text) ? [] : text.split(/\n+/u).slice(0, 3)
    const messages = lines.map(line => clean(line, 420)).filter(Boolean)
    return { ...empty(), send: messages.length > 0, messages }
  }
  const values = Array.isArray(object.messages) ? object.messages : [object.messages]
  const messages = values.slice(0, 3).map(value => clean(value, 420)).filter(Boolean)
  const delta: Delta = {}
  const changes = object.relationship_delta as Record<string, unknown> | undefined
  for (const key of ['affection', 'trust', 'hurt'] as const) {
    const value = changes?.[key]
    if (typeof value === 'number' && Number.isFinite(value)) delta[key] = clamp(value, -0.1, key === 'hurt' ? 0.15 : 0.1)
  }
  const sentiment = sentiments.find(value => value === object.user_sentiment)
  const recollection = (value: unknown, limit: number): Recollection[] => {
    if (typeof value === 'string') {
      const text = clean(value, limit)
      return text ? [{ text, confidence: null }] : []
    }
    if (!value || typeof value !== 'object') return []
    const { text, sourceMessageId, confidence } = value as Record<string, unknown>
    const sanitized = clean(text, limit)
    const source = id(sourceMessageId)
    return sanitized && source ? [{ text: sanitized, sourceMessageId: source,
      confidence: typeof confidence === 'number' && Number.isFinite(confidence) ? clamp(confidence) : null }] : []
  }
  const facts = Array.isArray(object.memory_add) ? object.memory_add.slice(0, 4).flatMap(value => recollection(value, 220)) : []
  const openThreads = Array.isArray(object.open_threads) ? object.open_threads.slice(0, 5).flatMap((value: unknown) => {
    if (!value || typeof value !== 'object') return []
    const { summary, sourceMessageId, evidence } = value as Record<string, unknown>
    const sanitized = clean(summary, 200)
    const quote = typeof evidence === 'string' && evidence.length <= 200 ? redact(evidence).trim() : ''
    const source = id(sourceMessageId)
    return sanitized && quote && source ? [{ summary: sanitized, sourceMessageId: source, evidence: quote }] : []
  }) : []
  const closeThreads = Array.isArray(object.close_threads) ? object.close_threads.slice(0, 5).map(id).filter(Boolean) : []
  return { send: object.send !== false && messages.length > 0, messages, sentiment, delta, facts,
    episode: recollection(object.episode, 260)[0], withdraw: object.wants_to_withdraw === true, openThreads, closeThreads }
}
