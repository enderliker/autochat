import type { ConnectionError, ConnectionResult, Preferences } from '../../shared/types'
import { parseDraft, type Draft } from '../parser'
import type { Prompt } from '../prompts'
import { apiEndpoint } from './config'
import { readJsonBounded, readTextBounded } from './http'
import { OLLAMA_EXTENDED_PREDICT, OLLAMA_TIMEOUT_MS, protocols, type Turn } from './protocols'

export interface Provider {
  draft(prompt: Prompt, signal: AbortSignal): Promise<Draft>
  test(): Promise<ConnectionResult>
}

type Log = (operation: 'generate' | 'test', status: string, tokens?: { input: number; output: number }) => void
type Config = Pick<Preferences, 'provider' | 'baseUrl' | 'model'>

class ProviderError extends Error {
  reason?: ConnectionError
  constructor(readonly code: string) { super(code) }
}

const connectionFailureCodes = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH', 'ENETUNREACH', 'ECONNRESET'])
const modelMissing = /(?:model[^.\n]{0,120}not found|try pulling)/iu
const mentionsThinking = /think/iu

function connectionFailure(error: unknown): boolean {
  if (!(error instanceof TypeError)) return false
  const cause = error.cause
  const code = cause && typeof cause === 'object' && 'code' in cause ? String((cause as { code: unknown }).code) : ''
  if (code) return connectionFailureCodes.has(code)
  return error.message === 'fetch failed' && !(cause instanceof Error)
}

const ollamaFailure = (code: string): ConnectionError => code === 'timeout' ? 'ollamaTimeout'
  : code === 'connection_error' ? 'ollamaNotRunning'
  : code === 'model_not_found' ? 'ollamaModelNotFound'
  : code === 'empty_response' ? 'emptyResponse' : 'connectionFailed'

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
      let extended = false
      let budget = limit
      while (true) {
        const response = await fetch(endpoint, {
          method: 'POST', headers: { ...protocol.headers(key), 'content-type': 'application/json' }, redirect: 'error',
          body: JSON.stringify(protocol.body(config.model, system, turns, budget, operation === 'test', omitThink)),
          signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        })
        if (!response.ok) {
          const status = response.status
          const detail = ollama ? await readTextBounded(response, 4096) : ''
          if (!ollama) await response.body?.cancel()
          if (ollama && status === 400 && !omitThink && mentionsThinking.test(detail)) { omitThink = true; continue }
          throw new ProviderError(ollama && status === 404 && modelMissing.test(detail) ? 'model_not_found' : `http_${status}`)
        }
        let payload: unknown
        try { payload = await readJsonBounded(response, 2 * 1024 * 1024) }
        catch (error) {
          if (error instanceof Error && error.message === 'response_too_large') throw new ProviderError('response_too_large')
          throw error
        }
        const { text, tokens, thinking } = protocol.read(payload as Parameters<typeof protocol.read>[0])
        if (ollama && !extended && !text.trim() && thinking?.trim()) { extended = true; budget = OLLAMA_EXTENDED_PREDICT; continue }
        if (!text.trim()) throw new ProviderError('empty_response')
        log(operation, 'ok', tokens)
        return text
      }
    } catch (error) {
      const code = error instanceof ProviderError ? error.code
        : timeout.aborted ? 'timeout'
        : connectionFailure(error) ? 'connection_error' : 'transport_error'
      if (!signal?.aborted) log(operation, code)
      const failure = new ProviderError(code)
      if (ollama) failure.reason = ollamaFailure(code)
      throw failure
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
        if (ollama) return { ok: false, code: error instanceof ProviderError && error.reason ? error.reason : 'connectionFailed' }
        return { ok: false, code: ['http_401', 'http_403'].includes(code) ? 'keyRejected'
          : code === 'http_429' ? 'rateLimited'
          : ['http_400', 'http_404', 'http_422', 'invalid_model'].includes(code) ? 'modelRejected'
          : code === 'empty_response' ? 'emptyResponse' : 'connectionFailed' }
      }
    },
  }
}
