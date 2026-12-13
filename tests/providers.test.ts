import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createProvider } from '../src/main/providers'
import { normalizeBaseUrl } from '../src/main/providers/config'
import { defaults, Store } from '../src/main/store'
import type { Prompt } from '../src/main/prompts'
import { TOKEN_HARBOR, type ProviderId } from '../src/shared/types'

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
  it.each(ids)('transforma la respuesta de %s y no añade claves al prompt', async provider => {
    const { path, wire } = protocols[provider]
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(Response.json(wire))
    vi.stubGlobal('fetch', fetch)
    const log = vi.fn()
    const client = createProvider({ provider, baseUrl: 'https://provider.example/v1/', model: 'fixture-model' }, secret, log, false, [otherSecret])
    expect(await client.draft(prompt, new AbortController().signal)).toMatchObject({ messages: ['hola [clave omitida]'], facts: [{ text: 'recuerdo [clave omitida]' }] })
    const [url, request] = fetch.mock.calls[0]
    expect(url).toBe(`https://provider.example${path}`)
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
      expect(seen.every(entry => entry.body.includes('conexión correcta') && !entry.body.includes(secret))).toBe(true)
      expect((await createProvider({ provider: 'anthropic', baseUrl: `${baseUrl}/redirect`, model: 'fixture-model' }, secret, vi.fn(), true).test()).ok).toBe(false)
      expect(seen.map(entry => entry.url)).not.toContain('/trap')
    } finally { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())) }
  })

  it('no registra errores crudos, claves ni mensajes', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'autochat-provider-'))
    const store = new Store(directory)
    vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>().mockResolvedValue(new Response(`texto privado ${secret}`, { status: 401 })))
    try {
      const client = createProvider({ ...defaults, baseUrl: TOKEN_HARBOR }, secret, store.log.bind(store))
      await expect(client.draft(prompt, new AbortController().signal)).rejects.toThrow('http_401')
      const log = readFileSync(join(directory, 'logs/main.log'), 'utf8')
      expect(JSON.parse(log)).toMatchObject({ operation: 'generate', status: 'http_401' })
      expect(log).not.toMatch(/fixture-credential|mensaje|texto privado/)
    } finally { rmSync(directory, { recursive: true, force: true }) }
  })

  it('solo permite HTTPS o localhost en desarrollo y rechaza credenciales y parámetros en la URL', () => {
    expect(normalizeBaseUrl(' https://provider.example/gateway/v1/ ', false)).toBe('https://provider.example/gateway/v1')
    expect(normalizeBaseUrl('http://localhost:8080', true)).toBe('http://localhost:8080')
    expect(() => normalizeBaseUrl('http://localhost:8080', false)).toThrow()
    for (const url of ['https://secret@example.com', 'https://example.com?secret', 'https://example.com/#secret', 'http://localhost.example.com', 'http://127.0.0.1']) {
      expect(() => normalizeBaseUrl(url, true)).toThrow()
    }
  })
})
