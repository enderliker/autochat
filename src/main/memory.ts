import { randomUUID } from 'node:crypto'
import type { BlockedTopic, Memory, MemoryItem, Message } from '../shared/types'
import type { Draft, Recollection } from './parser'
import { isBlocked, normalizeTopic } from './topics'

const tokens = (text: string) => new Set(normalizeTopic(text).split(' ').filter(word => word.length >= 3))
const overlap = (text: string, words: Set<string>) => [...tokens(text)].filter(word => words.has(word)).length

export function remember(memory: Memory, draft: Draft, sources: Message[], now: number, topics: BlockedTopic[] = []): void {
  const eligible = sources.filter(message => message.role === 'user' && !isBlocked(topics, message.text, message.id))
  const insert = (items: MemoryItem[], { text, sourceMessageId, confidence }: Recollection) => {
    const source = sourceMessageId ? eligible.find(message => message.id === sourceMessageId)
      : [...eligible].reverse().map(message => ({ message, score: overlap(text, tokens(message.text)) })).sort((left, right) => right.score - left.score)[0]?.message
    if (!source || isBlocked(topics, text, source.id)) return
    const words = [...tokens(text)]
    const duplicate = items.find(item => {
      if (item.text.toLowerCase() === text.toLowerCase()) return true
      const existing = tokens(item.text)
      return words.length >= 3 && words.filter(word => existing.has(word)).length / Math.max(words.length, existing.size) >= 0.84
    })
    if (!duplicate) items.push({ id: randomUUID(), text, ts: now, sourceMessageId: source.id, confidence, status: 'active', lastUsedAt: 0 })
  }
  draft.facts.forEach(fact => insert(memory.facts, fact))
  if (draft.episode) insert(memory.episodes, draft.episode)
  memory.facts = memory.facts.sort((left, right) => Math.max(right.ts, right.lastUsedAt) - Math.max(left.ts, left.lastUsedAt)).slice(0, 80)
  memory.episodes = memory.episodes.slice(-40)
}

export function contextMemory(memory: Memory, messages: Message[], now: number, topics: BlockedTopic[] = [], omittedSources = new Set<string>()) {
  const words = tokens(messages.slice(-6).map(message => message.text).join(' '))
  const allowed = (item: MemoryItem) => item.status === 'active' && !omittedSources.has(item.sourceMessageId) && !isBlocked(topics, item.text, item.sourceMessageId)
  const ranked = memory.facts.filter(allowed).map(item => ({ item, overlap: overlap(item.text, words) }))
  ranked.sort((left, right) => right.overlap - left.overlap || (right.overlap ? right.item.ts - left.item.ts : left.item.lastUsedAt - right.item.lastUsedAt))
  const chosen = ranked.slice(0, 8).map(({ item }) => { item.lastUsedAt = now; return item.text })
  return { facts: chosen, episodes: memory.episodes.filter(allowed).slice(-3).map(item => item.text) }
}
