import type { BlockedTopic, Message } from '../shared/types'

export function normalizeTopic(text: string): string {
  return text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').match(/[\p{L}\p{N}]+/gu)?.join(' ') ?? ''
}

export function containsTopic(text: string, topic: string): boolean {
  const phrase = normalizeTopic(topic)
  return Boolean(phrase) && ` ${normalizeTopic(text)} `.includes(` ${phrase} `)
}

export function isBlocked(topics: BlockedTopic[], text: string, sourceMessageId?: string): boolean {
  return topics.some(topic => (sourceMessageId && topic.sourceMessageIds.includes(sourceMessageId)) || containsTopic(text, topic.text))
}

export function filteredHistory(messages: Message[], topics: BlockedTopic[], privateThreads = new Set<string>()): Message[] {
  const omitted = new Set(messages.filter(message => isBlocked(topics, message.text, message.id) || (message.threadId && privateThreads.has(message.threadId))).map(message => message.id))
  const privateExchanges = new Set(messages.filter(message => message.exchangeId && (omitted.has(message.id) || (message.replyTo && omitted.has(message.replyTo))))
    .map(message => message.exchangeId))
  return messages.filter(message => !omitted.has(message.id) && !(message.replyTo && omitted.has(message.replyTo)) && !privateExchanges.has(message.exchangeId))
}
