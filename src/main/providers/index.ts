import type { ConnectionResult, Preferences } from '../../shared/types'
import { parseDraft, type Draft } from '../parser'
import type { Prompt } from '../prompts'
import { apiEndpoint } from './config'
import { protocols, type Turn } from './protocols'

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
  const endpoint = apiEndpoint(config.baseUrl, protocol.resource, development)
  const privateValues = [...new Set([key, ...secrets].filter(Boolean).flatMap(value => [value, JSON.stringify(value).slice(1, -1)]))]
    .sort((left, right) => right.length - left.length)
  const redact = (text: string) => privateValues.reduce((value, secret) => value.replaceAll(secret, '[clave omitida]'), text)

  async function request(operation: 'generate' | 'test', turns: Turn[], limit: number, system?: string, signal?: AbortSignal): Promise<string> {
    const timeout = AbortSignal.timeout(60_000)
    try {
      if (redact(config.model) !== config.model) throw new ProviderError('invalid_model')
      const response = await fetch(endpoint, {
        method: 'POST', headers: { ...protocol.headers(key), 'content-type': 'application/json' }, redirect: 'error',
        body: JSON.stringify(protocol.body(config.model, system, turns, limit)), signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      })
      if (!response.ok) {
        await response.body?.cancel()
        throw new ProviderError(`http_${response.status}`)
      }
      const { text, tokens } = protocol.read(await response.json())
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
        ? JSON.stringify({ id: message.id, texto: redact(message.text).slice(0, 1600) }) : redact(message.text).slice(0, 1600) }))
      turns.push({ role: 'user', content: redact(prompt.instruction) })
      return parseDraft(await request('generate', turns, 1024, redact(prompt.system), signal), redact)
    },
    async test() {
      try {
        await request('test', [{ role: 'user', content: 'Di únicamente: conexión correcta.' }], 128)
        return { ok: true, message: 'Conexión correcta.' }
      } catch (error) {
        const code = error instanceof ProviderError ? error.code : ''
        const message = ['http_401', 'http_403'].includes(code) ? 'El proveedor no aceptó la clave.'
          : code === 'http_429' ? 'El proveedor alcanzó el límite de solicitudes. Prueba más tarde.'
          : ['http_400', 'http_404', 'http_422', 'invalid_model'].includes(code) ? 'El proveedor no aceptó la solicitud. Revisa la URL y el modelo.'
          : code === 'empty_response' ? 'El modelo no devolvió texto. Prueba otro modelo.'
          : 'No se pudo conectar con el proveedor. Revisa la URL y la red.'
        return { ok: false, message }
      }
    },
  }
}
