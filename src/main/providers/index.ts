import type { ConnectionResult, Preferences } from '../../shared/types'
import { parseDraft, type Draft } from '../parser'
import type { Prompt } from '../prompts'
import { apiEndpoint } from './config'
import { readJsonBounded } from './http'
import { OLLAMA_TIMEOUT_MS, protocols, type Turn } from './protocols'

export interface Provider {
  draft(prompt: Prompt, signal: AbortSignal): Promise<Draft>
  test(): Promise<ConnectionResult>
}

type Log = (operation: 'generate' | 'test', status: string, tokens?: { input: number; output: number }) => void
type Config = Pick<Preferences, 'provider' | 'baseUrl' | 'model'>

class ProviderError extends Error {
  constructor(readonly code: string) { super(code) }
}

export function createProvider(config: Config, key: string, log: Log, development = false, secrets: string[] = []): Provider {
  const protocol = protocols[config.provider]
  const endpoint = apiEndpoint(config.provider, config.baseUrl, protocol.resource, development)
  const ollama = config.provider === 'ollama'
  const privateValues = [...new Set([key, ...secrets].filter(Boolean).flatMap(value => [value, JSON.stringify(value).slice(1, -1)]))]
    .sort((left, right) => right.length - left.length)
  const redact = (text: string) => privateValues.reduce((value, secret) => value.replaceAll(secret, '[clave omitida]'), text)

  async function request(operation: 'generate' | 'test', turns: Turn[], limit: number, system?: string, signal?: AbortSignal): Promise<string> {
    const timeout = AbortSignal.timeout(ollama ? OLLAMA_TIMEOUT_MS : 60_000)
    try {
      if (redact(config.model) !== config.model) throw new ProviderError('invalid_model')
      let omitThink = false
      let payload: unknown
      while (true) {
        const response = await fetch(endpoint, {
          method: 'POST', headers: { ...protocol.headers(key), 'content-type': 'application/json' }, redirect: 'error',
          body: JSON.stringify(protocol.body(config.model, system, turns, limit, operation === 'test', omitThink)), signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        })
        if (!response.ok) {
          const status = response.status
          await response.body?.cancel()
          if (ollama && status === 400 && !omitThink) { omitThink = true; continue }
          throw new ProviderError(`http_${status}`)
        }
        try { payload = await readJsonBounded(response, 2 * 1024 * 1024) }
        catch (error) {
          if (error instanceof Error && error.message === 'response_too_large') throw new ProviderError('response_too_large')
          throw error
        }
        break
      }
      const { text, tokens } = protocol.read(payload as Parameters<typeof protocol.read>[0])
      if (!text.trim()) throw new ProviderError('empty_response')
      log(operation, 'ok', tokens)
      return text
    } catch (error) {
      const code = error instanceof ProviderError ? error.code : timeout.aborted ? 'timeout' : 'connection_error'
      if (!signal?.aborted) log(operation, code)
      throw new ProviderError(code)
    }
  }

  return {
    async draft(prompt, signal) {
      const turns = prompt.messages.map(message => ({ role: message.role, content: message.role === 'user'
        ? JSON.stringify({ id: message.id, text: redact(message.text).slice(0, 1600) }) : redact(message.text).slice(0, 1600) }))
      turns.push({ role: 'user', content: redact(prompt.instruction) })
      return parseDraft(await request('generate', turns, 1024, redact(prompt.system), signal), redact)
    },
    async test() {
      try {
        await request('test', [{ role: 'user', content: 'Reply with exactly: Connection successful.' }], 128)
        return { ok: true, code: 'connected' }
      } catch (error) {
        const code = error instanceof ProviderError ? error.code : ''
        if (ollama) {
          return { ok: false, code: code === 'timeout' ? 'ollamaTimeout'
            : code === 'connection_error' ? 'ollamaNotRunning'
            : code === 'http_404' ? 'ollamaModelNotFound'
            : code === 'empty_response' ? 'emptyResponse' : 'connectionFailed' }
        }
        return { ok: false, code: ['http_401', 'http_403'].includes(code) ? 'keyRejected'
          : code === 'http_429' ? 'rateLimited'
          : ['http_400', 'http_404', 'http_422', 'invalid_model'].includes(code) ? 'modelRejected'
          : code === 'empty_response' ? 'emptyResponse' : 'connectionFailed' }
      }
    },
  }
}
