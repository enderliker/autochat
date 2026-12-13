import type { ProviderId } from '../../shared/types'

export type Turn = { role: 'user' | 'assistant'; content: string }
type Tokens = { input: number; output: number }
type ContentPart = { type?: string; text?: string }
type WireResponse = {
  content?: ContentPart[]
  choices?: { message?: { content?: string } }[]
  output?: { type?: string; content?: ContentPart[] }[]
  usage?: { input_tokens?: number; output_tokens?: number; prompt_tokens?: number; completion_tokens?: number }
}

type Protocol = {
  resource: string
  headers(key: string): Record<string, string>
  body(model: string, system: string | undefined, turns: Turn[], limit: number): unknown
  read(response: WireResponse): { text: string; tokens: Tokens }
}

const bearer = (key: string) => ({ authorization: `Bearer ${key}` })
const count = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0
const textParts = (parts: ContentPart[] | undefined, type: string) => Array.isArray(parts)
  ? parts.flatMap(part => part?.type === type && typeof part.text === 'string' ? [part.text] : []).join('\n') : ''

export const protocols: Record<ProviderId, Protocol> = {
  anthropic: {
    resource: 'messages', headers: key => ({ 'x-api-key': key, 'anthropic-version': '2023-06-01' }),
    body: (model, system, turns, limit) => ({ model, system, max_tokens: limit, messages: turns[0]?.role === 'assistant'
      ? [{ role: 'user', content: '(Beginning of available chat history)' }, ...turns] : turns }),
    read: response => ({ text: textParts(response?.content, 'text'),
      tokens: { input: count(response?.usage?.input_tokens), output: count(response?.usage?.output_tokens) } }),
  },
  'openai-chat': {
    resource: 'chat/completions', headers: bearer,
    body: (model, system, turns, limit) => ({ model, max_completion_tokens: limit, store: false,
      messages: system ? [{ role: 'system', content: system }, ...turns] : turns }),
    read: response => ({ text: typeof response?.choices?.[0]?.message?.content === 'string' ? response.choices[0].message.content : '',
      tokens: { input: count(response?.usage?.prompt_tokens), output: count(response?.usage?.completion_tokens) } }),
  },
  'openai-responses': {
    resource: 'responses', headers: bearer,
    body: (model, system, turns, limit) => ({ model, instructions: system, input: turns, max_output_tokens: limit, store: false }),
    read: response => ({ text: Array.isArray(response?.output) ? response.output.filter(item => item?.type === 'message')
      .map(item => textParts(item.content, 'output_text')).filter(Boolean).join('\n') : '',
    tokens: { input: count(response?.usage?.input_tokens), output: count(response?.usage?.output_tokens) } }),
  },
}
