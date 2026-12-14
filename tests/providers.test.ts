import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createProvider } from '../src/main/providers'
import { apiEndpoint, normalizeBaseUrl } from '../src/main/providers/config'
import { listModels } from '../src/main/providers/models'
import { estimateOllamaTokens, OLLAMA_EXTENDED_PREDICT, OLLAMA_NUM_CTX, OLLAMA_KEEP_ALIVE, protocols as protocolTable, trimOllamaTurns } from '../src/main/providers/protocols'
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
  ollama: { path: '/api/chat', wire: { message: { content: output }, prompt_eval_count: 4, eval_count: 8 } },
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
    expect(request?.headers).toMatchObject(provider === 'anthropic' ? { 'x-api-key': secret, 'anthropic-version': '2023-06-01' }
      : provider === 'ollama' ? { 'content-type': 'application/json' } : { authorization: `Bearer ${secret}` })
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

describe('ollama', () => {
  const config = { provider: 'ollama' as const, baseUrl: PROVIDERS.ollama.baseUrl, model: 'llama3.2:latest' }

  it('sends the native chat body without an Authorization header', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(Response.json({ message: { content: output }, prompt_eval_count: 12, eval_count: 34 }))
    vi.stubGlobal('fetch', fetch)
    const log = vi.fn()
    const client = createProvider({ ...config, baseUrl: 'http://127.0.0.1:11434/v1/' }, '', log, false, [secret, otherSecret])
    expect(await client.draft(prompt, new AbortController().signal)).toMatchObject({ messages: ['hola [clave omitida]'], facts: [{ text: 'recuerdo [clave omitida]' }] })
    const [url, request] = fetch.mock.calls[0]
    expect(String(url)).toBe('http://127.0.0.1:11434/api/chat')
    expect(request?.headers).not.toHaveProperty('authorization')
    const body = JSON.parse(String(request?.body))
    expect(body).toMatchObject({ model: 'llama3.2:latest', stream: false, format: 'json', think: false, keep_alive: OLLAMA_KEEP_ALIVE, options: { num_ctx: OLLAMA_NUM_CTX, num_predict: 1024 } })
    expect(OLLAMA_KEEP_ALIVE).toBe('30m')
    expect(body.messages[0]).toEqual({ role: 'system', content: 'persona [clave omitida]' })
    expect(body.messages.at(-1)).toEqual({ role: 'user', content: 'respuesta [clave omitida]' })
    expect(String(request?.body)).not.toContain(secret)
    expect(log).toHaveBeenCalledWith('generate', 'ok', { input: 12, output: 34 })
  })

  it('tests the connection without JSON format, history, or a key', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(Response.json({ message: { content: 'Connection successful.' }, prompt_eval_count: 3, eval_count: 4 }))
    vi.stubGlobal('fetch', fetch)
    expect(await createProvider(config, '', vi.fn(), false).test()).toEqual({ ok: true, code: 'connected' })
    const [url, request] = fetch.mock.calls[0]
    expect(String(url)).toBe('http://127.0.0.1:11434/api/chat')
    expect(request?.headers).not.toHaveProperty('authorization')
    const body = JSON.parse(String(request?.body))
    expect(body.format).toBeUndefined()
    expect(body.messages).toEqual([{ role: 'user', content: 'Reply with exactly: Connection successful.' }])
  })

  it('does not retry without think when the 400 body does not mention thinking', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(Response.json({ error: 'invalid options' }, { status: 400 }))
    vi.stubGlobal('fetch', fetch)
    await expect(createProvider(config, '', vi.fn(), false).draft(prompt, new AbortController().signal)).rejects.toThrow('http_400')
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(JSON.parse(String(fetch.mock.calls[0][1]?.body)).think).toBe(false)
  })

  it('retries once with a larger num_predict when only thinking output came back', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(Response.json({ message: { content: '', thinking: 'pesando la respuesta' }, eval_count: 1024 }))
      .mockResolvedValueOnce(Response.json({ message: { content: output }, prompt_eval_count: 7, eval_count: 9 }))
    vi.stubGlobal('fetch', fetch)
    const log = vi.fn()
    expect(await createProvider(config, '', log, false, [secret, otherSecret]).draft(prompt, new AbortController().signal)).toMatchObject({ messages: ['hola [clave omitida]'] })
    expect(fetch).toHaveBeenCalledTimes(2)
    const first = JSON.parse(String(fetch.mock.calls[0][1]?.body))
    const second = JSON.parse(String(fetch.mock.calls[1][1]?.body))
    expect(first.options.num_predict).toBe(1024)
    expect(second.options.num_predict).toBe(OLLAMA_EXTENDED_PREDICT)
    expect(second.options.num_ctx).toBe(OLLAMA_NUM_CTX)
    expect(log).toHaveBeenCalledWith('generate', 'ok', { input: 7, output: 9 })
    expect(log).not.toHaveBeenCalledWith('generate', 'empty_response')
  })

  it('retries once without think when the model rejects it', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(Response.json({ error: 'think is not supported' }, { status: 400 }))
      .mockResolvedValueOnce(Response.json({ message: { content: output } }))
    vi.stubGlobal('fetch', fetch)
    expect(await createProvider(config, '', vi.fn(), false, [secret, otherSecret]).draft(prompt, new AbortController().signal)).toMatchObject({ messages: ['hola [clave omitida]'] })
    expect(fetch).toHaveBeenCalledTimes(2)
    const first = JSON.parse(String(fetch.mock.calls[0][1]?.body))
    const second = JSON.parse(String(fetch.mock.calls[1][1]?.body))
    expect(first.think).toBe(false)
    expect(second).not.toHaveProperty('think')
    expect(second.format).toBe('json')
  })

  it('maps failures to friendly Ollama errors', async () => {
    vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>().mockResolvedValue(Response.json({ error: 'model "missing" not found, try pulling it first' }, { status: 404 })))
    expect(await createProvider(config, '', vi.fn(), false).test()).toEqual({ ok: false, code: 'ollamaModelNotFound' })
    vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>().mockResolvedValue(new Response(null, { status: 404 })))
    expect(await createProvider({ ...config, model: 'missing' }, '', vi.fn(), false).test()).toEqual({ ok: false, code: 'connectionFailed' })
    vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>().mockRejectedValue(new TypeError('fetch failed')))
    expect(await createProvider(config, '', vi.fn(), false).test()).toEqual({ ok: false, code: 'ollamaNotRunning' })
    vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>().mockResolvedValue(Response.json({ message: { content: '  ' } })))
    expect(await createProvider(config, '', vi.fn(), false).test()).toEqual({ ok: false, code: 'emptyResponse' })
  })

  it('reports missing models with dots or colons in their names as model-not-found', async () => {
    for (const model of ['qwen3:0.6b', 'llama3.2:3b', 'tinyllama']) {
      const body = { error: `model '${model}' not found` }
      vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>().mockResolvedValue(Response.json(body, { status: 404 })))
      expect(await createProvider({ ...config, model }, '', vi.fn(), false).test()).toEqual({ ok: false, code: 'ollamaModelNotFound' })
      vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>().mockResolvedValue(Response.json({ error: `model '${model}' not found, try pulling it first` }, { status: 404 })))
      await expect(createProvider({ ...config, model }, '', vi.fn(), false).draft(prompt, new AbortController().signal))
        .rejects.toMatchObject({ reason: 'ollamaModelNotFound' })
    }
    vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>().mockResolvedValue(Response.json({ error: 'model not found' }, { status: 404 })))
    expect(await createProvider({ ...config, model: 'qwen2.5:0.5b' }, '', vi.fn(), false).test()).toEqual({ ok: false, code: 'ollamaModelNotFound' })
  })

  it('keeps a bare 404 generic in both the connection test and the chat flow', async () => {
    vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>().mockResolvedValue(new Response(null, { status: 404 })))
    expect(await createProvider({ ...config, model: 'qwen3:0.6b' }, '', vi.fn(), false).test()).toEqual({ ok: false, code: 'connectionFailed' })
    vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>().mockResolvedValue(Response.json({ path: 'unknown' }, { status: 404 })))
    await expect(createProvider({ ...config, model: 'qwen3:0.6b' }, '', vi.fn(), false).draft(prompt, new AbortController().signal))
      .rejects.toMatchObject({ reason: 'connectionFailed' })
  })

  it('reports the interruption reason for the chat flow without logging error bodies', async () => {
    const modelLog = vi.fn()
    vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>().mockResolvedValue(Response.json({ error: `model "missing" not found ${secret}` }, { status: 404 })))
    await expect(createProvider({ ...config, model: 'missing' }, '', modelLog, false).draft(prompt, new AbortController().signal))
      .rejects.toMatchObject({ reason: 'ollamaModelNotFound' })
    expect(modelLog).toHaveBeenCalledWith('generate', 'model_not_found')
    expect(JSON.stringify(modelLog.mock.calls)).not.toContain(secret)

    vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>().mockRejectedValue(Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }) })))
    await expect(createProvider(config, '', vi.fn(), false).draft(prompt, new AbortController().signal)).rejects.toMatchObject({ reason: 'ollamaNotRunning' })
  })

  it('does not treat redirects, TLS failures, or invalid responses as a stopped server', async () => {
    const redirect = Object.assign(new TypeError('fetch failed'), { cause: new Error('unexpected redirect') })
    vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>().mockRejectedValue(redirect))
    expect(await createProvider(config, '', vi.fn(), false).test()).toEqual({ ok: false, code: 'connectionFailed' })
    const tls = Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('self-signed certificate'), { code: 'DEPTH_ZERO_SELF_SIGNED_CERT' }) })
    vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>().mockRejectedValue(tls))
    expect(await createProvider(config, '', vi.fn(), false).test()).toEqual({ ok: false, code: 'connectionFailed' })
    vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>().mockResolvedValue(new Response('not json', { status: 200 })))
    expect(await createProvider(config, '', vi.fn(), false).test()).toEqual({ ok: false, code: 'connectionFailed' })
  })

  it('does not report an invalid or oversized catalog as a stopped server', async () => {
    vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>().mockResolvedValue(new Response('not json', { status: 200 })))
    expect(await listModels(config, '', false, new AbortController().signal)).toEqual({ ok: false, code: 'modelsUnavailable' })
    vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>().mockResolvedValue(new Response('x'.repeat(9 * 1024 * 1024), { status: 200 })))
    expect(await listModels(config, '', false, new AbortController().signal)).toEqual({ ok: false, code: 'modelsUnavailable' })
  })

  it('retries over HTTP when think is rejected or only thinking output arrives', async () => {
    const seen: string[] = []
    let mode: 'think' | 'thinking-only' = 'think'
    const server = createServer(async (request, response) => {
      let body = ''
      for await (const chunk of request) body += String(chunk)
      seen.push(body)
      if (seen.length === 1) {
        response.writeHead(mode === 'think' ? 400 : 200, { 'content-type': 'application/json' })
        response.end(JSON.stringify(mode === 'think' ? { error: 'think is not supported' } : { message: { content: '', thinking: 'razonando' } }))
        return
      }
      response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ message: { content: output } }))
    })
    try {
      await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
      const address = server.address()
      if (!address || typeof address === 'string') throw new Error('Sin puerto de prueba')
      const client = createProvider({ provider: 'ollama', baseUrl: `http://127.0.0.1:${address.port}`, model: 'gpt-oss' }, '', vi.fn(), false, [secret, otherSecret])
      expect(await client.draft(prompt, new AbortController().signal)).toMatchObject({ messages: ['hola [clave omitida]'] })
      expect(seen).toHaveLength(2)
      expect(JSON.parse(seen[0]).think).toBe(false)
      expect(JSON.parse(seen[1])).not.toHaveProperty('think')
      seen.length = 0
      mode = 'thinking-only'
      expect(await client.draft(prompt, new AbortController().signal)).toMatchObject({ messages: ['hola [clave omitida]'] })
      expect(seen).toHaveLength(2)
      expect(JSON.parse(seen[0]).options.num_predict).toBe(1024)
      expect(JSON.parse(seen[1]).options.num_predict).toBe(OLLAMA_EXTENDED_PREDICT)
    } finally { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())) }
  })

  it('treats a blocked redirect as a failed connection, not a stopped Ollama', async () => {
    const server = createServer((request, response) => {
      if (request.url === '/trap') { response.writeHead(200, { 'content-type': 'application/json' }).end('{}'); return }
      response.writeHead(307, { location: '/trap' }).end()
    })
    try {
      await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
      const address = server.address()
      if (!address || typeof address === 'string') throw new Error('Sin puerto de prueba')
      expect(await createProvider({ provider: 'ollama', baseUrl: `http://127.0.0.1:${address.port}`, model: 'llama3.2:latest' }, '', vi.fn(), false).test())
        .toEqual({ ok: false, code: 'connectionFailed' })
    } finally { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())) }
  })

  it('lists installed models from /api/tags without filtering them by an empty key', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(Response.json({ models: [{ name: 'llama3.2:latest' }, { model: 'qwen3:8b' }, { name: '<invalid>' }] }))
    vi.stubGlobal('fetch', fetch)
    expect(await listModels(config, '', false, new AbortController().signal)).toEqual({ ok: true, models: ['llama3.2:latest', 'qwen3:8b'] })
    const [url, request] = fetch.mock.calls[0]
    expect(String(url)).toBe('http://127.0.0.1:11434/api/tags')
    expect(request).toMatchObject({ method: 'GET', redirect: 'error' })
    expect(request?.headers).not.toHaveProperty('authorization')
    expect(request?.body).toBeUndefined()
  })

  it('reports an empty catalog and an unreachable server', async () => {
    vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>().mockResolvedValue(Response.json({ models: [] })))
    expect(await listModels(config, '', false, new AbortController().signal)).toEqual({ ok: false, code: 'ollamaNoModels' })
    vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>().mockRejectedValue(new TypeError('fetch failed')))
    expect(await listModels(config, '', false, new AbortController().signal)).toEqual({ ok: false, code: 'ollamaNotRunning' })
  })

  it('trims the oldest history while keeping the system prompt and the latest turns', () => {
    const turns = Array.from({ length: 60 }, (_, index) => ({ role: index % 2 === 0 ? 'user' as const : 'assistant' as const, content: 'x'.repeat(1600) }))
    const kept = trimOllamaTurns('sistema', turns, 1024)
    expect(kept.length).toBeLessThan(turns.length)
    expect(kept.slice(-2)).toEqual(turns.slice(-2))
    const body = protocolTable.ollama.body('fixture-model', 'sistema', turns, 1024) as { messages: { role: string }[] }
    expect(body.messages[0]).toEqual({ role: 'system', content: 'sistema' })
    expect(body.messages.length).toBeLessThan(turns.length + 1)
    expect(trimOllamaTurns(undefined, turns.slice(0, 2), 1024)).toEqual(turns.slice(0, 2))
  })

  it('keeps long accented history inside num_ctx minus num_predict', () => {
    const accented = 'áéíóúñü¿¡ÁÉÍÓÚÑÜ'.repeat(100).slice(0, 1600)
    const system = 'ñáéíóú'.repeat(1000).slice(0, 6000)
    const turns = Array.from({ length: 40 }, (_, index) => ({ role: index % 2 === 0 ? 'user' as const : 'assistant' as const,
      content: index % 2 === 0 ? JSON.stringify({ id: `id-${index}`, text: accented }) : accented }))
    const kept = trimOllamaTurns(system, turns, 1024)
    const tokens = estimateOllamaTokens(system, kept)
    expect(tokens).toBeLessThanOrEqual(OLLAMA_NUM_CTX - 1024)
    expect(kept.length).toBeLessThan(turns.length)
    expect(kept.slice(-2)).toEqual(turns.slice(-2))
    expect(Math.ceil(kept.reduce((sum, turn) => sum + turn.content.length, 0) / 3)).toBeLessThanOrEqual(OLLAMA_NUM_CTX)
    const body = protocolTable.ollama.body('fixture-model', system, turns, 1024) as { messages: { role: string }[] }
    expect(body.messages.length).toBe(kept.length + 1)
  })

  it('allows plaintext only on loopback for Ollama, in packaged builds too, and normalizes pasted paths', () => {
    expect(normalizeBaseUrl('ollama', 'http://127.0.0.1:11434', false)).toBe('http://127.0.0.1:11434')
    expect(normalizeBaseUrl('ollama', 'http://localhost:11434/', false)).toBe('http://127.0.0.1:11434')
    expect(normalizeBaseUrl('ollama', 'http://[::1]:11434', false)).toBe('http://[::1]:11434')
    expect(normalizeBaseUrl('ollama', 'https://ollama.example.com/v1/', false)).toBe('https://ollama.example.com')
    expect(normalizeBaseUrl('ollama', 'https://ollama.example.com/api', false)).toBe('https://ollama.example.com')
    expect(normalizeBaseUrl('ollama', 'http://127.0.0.1:11434/api/chat', false)).toBe('http://127.0.0.1:11434')
    expect(apiEndpoint('ollama', 'http://localhost:11434/v1', 'chat', false)).toBe('http://127.0.0.1:11434/api/chat')
    expect(apiEndpoint('ollama', 'https://proxy.example/ollama', 'tags', false)).toBe('https://proxy.example/ollama/api/tags')
    for (const url of ['http://192.168.1.10:11434', 'http://localhost.evil.com', 'http://127.0.0.1.nip.io:11434', 'http://0.0.0.0:11434',
      'https://user:pass@ollama.example.com', 'https://ollama.example.com/api/chat?x=1']) {
      expect(() => normalizeBaseUrl('ollama', url, false)).toThrow()
      expect(() => normalizeBaseUrl('ollama', url, true)).toThrow()
    }
    expect(() => normalizeBaseUrl('openai-chat', 'http://127.0.0.1:11434', true)).toThrow()
    expect(() => normalizeBaseUrl('anthropic', 'http://[::1]:11434', false)).toThrow()
  })
})
