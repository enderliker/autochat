import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createProvider } from '../src/main/providers'
import { apiEndpoint, normalizeBaseUrl } from '../src/main/providers/config'
import { listModels } from '../src/main/providers/models'
import { readJsonBounded } from '../src/main/providers/http'
import { defaults, Store } from '../src/main/store'
import type { Prompt } from '../src/main/prompts'
import { PROVIDERS, type ProviderId } from '../src/shared/types'

const secret = 'fixture-credential-12345'
const otherSecret = 'fixture-credential-other'
const output = JSON.stringify({ messages: [`hola ${secret}`], memory_add: [`recuerdo ${otherSecret}`] })
const protocols = {
  anthropic: { path: '/v1/messages', wire: { content: [{ type: 'thinking', thinking: 'ignore' }, { type: 'text', text: output }], usage: { input_tokens: 4, output_tokens: 8 } } },
  'openai-chat': { path: '/v1/chat/completions', wire: { choices: [{ message: { content: output } }], usage: { prompt_tokens: 4, completion_tokens: 8 } } },
  'openai-responses': { path: '/v1/responses', wire: { output: [{ type: 'reasoning' }, { type: 'message', content: [{ type: 'output_text', text: output }] }], usage: { input_tokens: 4, output_tokens: 8 } } },
}
const ids = Object.keys(protocols) as ProviderId[]
const prompt: Prompt = { system: `persona ${otherSecret}`, instruction: `respuesta ${secret}`,
  messages: [{ id: 'one', text: `mensaje ${secret}`, role: 'user', kind: 'user', ts: 1 }] }

afterEach(() => vi.unstubAllGlobals())

describe('proveedores', () => {
  it('rejects oversized JSON response bodies before parsing them', async () => {
    await expect(readJsonBounded(new Response('x'.repeat(129)), 128)).rejects.toThrow('response_too_large')
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(Response.json({ payload: 'x'.repeat(2 * 1024 * 1024) }))
    vi.stubGlobal('fetch', fetch)
    const log = vi.fn()
    const client = createProvider({ provider: 'openai-chat', baseUrl: PROVIDERS['openai-chat'].baseUrl, model: 'fixture-model' }, secret, log)
    await expect(client.draft(prompt, new AbortController().signal)).rejects.toThrow('response_too_large')
    expect(log).toHaveBeenCalledWith('generate', 'response_too_large')
  })

  it.each(ids)('transforma la respuesta de %s y no añade claves al prompt', async provider => {
    const { path, wire } = protocols[provider]
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(Response.json(wire))
    vi.stubGlobal('fetch', fetch)
    const log = vi.fn()
    const baseUrl = PROVIDERS[provider].baseUrl
    const client = createProvider({ provider, baseUrl: `${baseUrl}/v1/`, model: 'fixture-model' }, secret, log, false, [otherSecret])
    expect(await client.draft(prompt, new AbortController().signal)).toMatchObject({ messages: ['hola [clave omitida]'], facts: [{ text: 'recuerdo [clave omitida]' }] })
    const [url, request] = fetch.mock.calls[0]
    expect(url).toBe(`${baseUrl}${path}`)
    expect(request?.redirect).toBe('error')
    expect(request?.headers).toMatchObject(provider === 'anthropic' ? { 'x-api-key': secret, 'anthropic-version': '2023-06-01' } : { authorization: `Bearer ${secret}` })
    expect(request?.body).not.toContain(secret)
    expect(request?.body).not.toContain(otherSecret)
    expect(log).toHaveBeenCalledWith('generate', 'ok', { input: 4, output: 8 })
  })

  it('prueba los tres endpoints por HTTP local sin historial y no sigue redirecciones', async () => {
    const seen: { url: string; body: string }[] = []
    const server = createServer(async (request, response) => {
      const url = request.url ?? ''
      let body = ''
      for await (const chunk of request) body += String(chunk)
      seen.push({ url, body })
      if (url.startsWith('/redirect/')) { response.writeHead(307, { location: '/trap' }).end(); return }
      const protocol = Object.values(protocols).find(item => item.path === url)
      response.writeHead(protocol ? 200 : 404, { 'content-type': 'application/json' }).end(JSON.stringify(protocol?.wire ?? {}))
    })
    try {
      await new Promise<void>(resolve => server.listen(0, resolve))
      const address = server.address()
      if (!address || typeof address === 'string') throw new Error('Sin puerto de prueba')
      const baseUrl = `http://localhost:${address.port}`
      for (const provider of ids) {
        const result = await createProvider({ provider, baseUrl, model: 'fixture-model' }, secret, vi.fn(), true).test()
        expect(result.ok).toBe(true)
      }
      expect(seen.map(entry => entry.url)).toEqual(ids.map(provider => protocols[provider].path))
      expect(seen.every(entry => entry.body.includes('Connection successful') && !entry.body.includes(secret))).toBe(true)
      expect((await createProvider({ provider: 'anthropic', baseUrl: `${baseUrl}/redirect`, model: 'fixture-model' }, secret, vi.fn(), true).test()).ok).toBe(false)
      expect(seen.map(entry => entry.url)).not.toContain('/trap')
    } finally { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())) }
  })

  it('no registra errores crudos, claves ni mensajes', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'autochat-provider-'))
    const store = new Store(directory)
    vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>().mockResolvedValue(new Response(`texto privado ${secret}`, { status: 401 })))
    try {
      const client = createProvider({ ...defaults, model: 'fixture-model' }, secret, store.log.bind(store))
      await expect(client.draft(prompt, new AbortController().signal)).rejects.toThrow('http_401')
      const log = readFileSync(join(directory, 'logs/main.log'), 'utf8')
      expect(JSON.parse(log)).toMatchObject({ operation: 'generate', status: 'http_401' })
      expect(log).not.toMatch(/fixture-credential|mensaje|texto privado/)
    } finally { rmSync(directory, { recursive: true, force: true }) }
  })

  it('supports HTTPS gateways and restricts plaintext transport to localhost in development', () => {
    expect(normalizeBaseUrl('openai-chat', ' https://api.openai.com/v1/ ', false)).toBe('https://api.openai.com')
    expect(normalizeBaseUrl('anthropic', 'http://localhost:8080', true)).toBe('http://localhost:8080')
    expect(() => normalizeBaseUrl('anthropic', 'http://localhost:8080', false)).toThrow()
    expect(apiEndpoint('anthropic', 'https://api.arena.ai', 'messages', false)).toBe('https://api.arena.ai/v1/messages')
    expect(apiEndpoint('openai-chat', 'https://api.arena.ai/v1', 'chat/completions', false)).toBe('https://api.arena.ai/v1/chat/completions')
    expect(apiEndpoint('openai-responses', 'https://gateway.example/api/v2', 'responses', false)).toBe('https://gateway.example/api/v2/responses')
    expect(apiEndpoint('anthropic', 'https://gateway.example/anthropic/v1/', 'models', false)).toBe('https://gateway.example/anthropic/v1/models')
    for (const url of ['https://secret@api.anthropic.com', 'https://api.anthropic.com?secret', 'https://api.anthropic.com/#secret', 'https://api.anthropic.com/v1/messages',
      'http://localhost.example.com', 'http://127.0.0.1']) {
      expect(() => normalizeBaseUrl('anthropic', url, true)).toThrow()
    }
  })

  it('lists OpenAI-compatible models without sending prompt text or changing the configured version path', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(Response.json({ data: [{ id: 'router-auto' }, { id: 'router-auto' }, { id: '<invalid>' }, { id: secret }] }))
    vi.stubGlobal('fetch', fetch)
    const models = await listModels({ provider: 'openai-chat', baseUrl: 'https://gateway.example/openai/v2' }, secret, false, new AbortController().signal)
    expect(models).toEqual({ ok: true, models: ['router-auto'] })
    const [url, request] = fetch.mock.calls[0]
    expect(String(url)).toBe('https://gateway.example/openai/v2/models')
    expect(request).toMatchObject({ method: 'GET', headers: { authorization: `Bearer ${secret}` }, redirect: 'error' })
    expect(request?.body).toBeUndefined()
  })

  it('supports Anthropic-compatible model pagination and retries catalog authentication with Bearer on the same endpoint', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(Response.json({ data: [{ id: 'first-model' }], has_more: true, last_id: 'first-model' }))
      .mockResolvedValueOnce(Response.json({ data: [{ id: 'second-model' }], has_more: false }))
    vi.stubGlobal('fetch', fetch)
    expect(await listModels({ provider: 'anthropic', baseUrl: 'https://gateway.example' }, secret, false, new AbortController().signal))
      .toEqual({ ok: true, models: ['first-model', 'second-model'] })
    expect(fetch.mock.calls[0][1]?.headers).toMatchObject({ 'x-api-key': secret, 'anthropic-version': '2023-06-01' })
    expect(fetch.mock.calls[1][1]?.headers).toMatchObject({ authorization: `Bearer ${secret}` })
    expect(fetch.mock.calls[2][0].toString()).toBe('https://gateway.example/v1/models?after_id=first-model')
  })
})
