import type { ProviderId } from '../../shared/types'

export type Turn = { role: 'user' | 'assistant'; content: string }
type Tokens = { input: number; output: number }
type ContentPart = { type?: string; text?: string }
type WireResponse = {
  content?: ContentPart[]
  choices?: { message?: { content?: string } }[]
  output?: { type?: string; content?: ContentPart[] }[]
  usage?: { input_tokens?: number; output_tokens?: number; prompt_tokens?: number; completion_tokens?: number }
  message?: { content?: string }
  prompt_eval_count?: number
  eval_count?: number
}

type Protocol = {
  resource: string
  headers(key: string): Record<string, string>
  body(model: string, system: string | undefined, turns: Turn[], limit: number, test?: boolean, omitThink?: boolean): unknown
  read(response: WireResponse): { text: string; tokens: Tokens }
}

const bearer = (key: string) => ({ authorization: `Bearer ${key}` })
const count = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0
const textParts = (parts: ContentPart[] | undefined, type: string) => Array.isArray(parts)
  ? parts.flatMap(part => part?.type === type && typeof part.text === 'string' ? [part.text] : []).join('\n') : ''

export const OLLAMA_NUM_CTX = 8192
export const OLLAMA_TIMEOUT_MS = 300_000

const estimateTokens = (text: string) => Math.ceil(text.length / 4)

export function trimOllamaTurns(system: string | undefined, turns: Turn[], limit: number): Turn[] {
  const budget = OLLAMA_NUM_CTX - limit
  const kept = [...turns]
  const total = () => estimateTokens(system ?? '') + kept.reduce((sum, turn) => sum + estimateTokens(turn.content), 0)
  while (kept.length > 2 && total() > budget) kept.shift()
  return kept
}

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
  ollama: {
    resource: 'chat', headers: () => ({}),
    body: (model, system, turns, limit, test = false, omitThink = false) => {
      const kept = trimOllamaTurns(system, turns, limit)
      const messages = system ? [{ role: 'system', content: system }, ...kept] : kept
      return { model, messages, stream: false, ...(test ? {} : { format: 'json' }), ...(omitThink ? {} : { think: false }),
        options: { num_ctx: OLLAMA_NUM_CTX, num_predict: limit } }
    },
    read: response => ({ text: typeof response?.message?.content === 'string' ? response.message.content : '',
      tokens: { input: count(response?.prompt_eval_count), output: count(response?.eval_count) } }),
  },
}
