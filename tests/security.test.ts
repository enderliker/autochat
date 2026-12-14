import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PROVIDERS } from '../src/shared/types'
import { activeCredential, publicSettings, readSecret, resolveConnection, settingsPatch } from '../src/main/security'
import { createProvider } from '../src/main/providers'
import type { Prompt } from '../src/main/prompts'
import { defaults, Store } from '../src/main/store'

const storage = vi.hoisted(() => ({
  isEncryptionAvailable: vi.fn(() => true),
  getSelectedStorageBackend: () => 'fixture',
  encryptString: (value: string) => Buffer.from([...value].reverse().join('')),
  decryptString: (value: Buffer) => [...value.toString()].reverse().join(''),
}))
vi.mock('electron', () => ({ safeStorage: storage }))

beforeEach(() => storage.isEncryptionAvailable.mockReturnValue(true))

describe('credenciales', () => {
  it('cifra una clave por proveedor y solo la reutiliza en la URL donde se guardó', () => {
    const anthropic = settingsPatch(defaults, { apiKey: 'fake-anthropic' }, false).settings
    const openai = settingsPatch(anthropic, { provider: 'openai-chat', model: 'fixture-model', apiKey: 'fake-openai' }, false).settings
    expect(readSecret(activeCredential(openai))).toBe('fake-openai')
    expect(readSecret(openai.credentials.anthropic)).toBe('fake-anthropic')
    expect(JSON.stringify(publicSettings(openai, false))).not.toMatch(/fake-openai|fake-anthropic|"credentials"/)
    expect(settingsPatch(openai, { baseUrl: 'http://localhost:8080' }, true, true).key).toBeUndefined()
    expect(settingsPatch(openai, { baseUrl: 'https://another.example' }, false, true).key).toBeUndefined()
    expect(resolveConnection(openai, { baseUrl: 'https://api.openai.com/v1' }, false).key).toBe('fake-openai')
    expect(resolveConnection(openai, { baseUrl: 'https://custom.example' }, false).key).toBeUndefined()
    expect(settingsPatch(openai, { provider: 'anthropic', model: 'fixture-model' }, false, true).key).toBe('fake-anthropic')
    expect(openai.baseUrl).toBe(PROVIDERS['openai-chat'].baseUrl)
  })

  it('sin llavero no escribe nuevas claves en texto plano y puede probarlas sin guardarlas', () => {
    storage.isEncryptionAvailable.mockReturnValue(false)
    expect(() => settingsPatch(defaults, { apiKey: 'fake-key' }, false)).toThrow('autochat:encryptionUnavailable')
    expect(settingsPatch(defaults, { apiKey: 'fake-key', model: 'fixture-model' }, false, true)).toEqual({ settings: { ...defaults, model: 'fixture-model' }, key: 'fake-key' })
  })

  it('persists conversational preferences independently of provider setup', () => {
    const updated = settingsPatch(defaults, { proactive: false, simulateTyping: false, replyStyle: 'expressive' }, false).settings
    expect(updated).toMatchObject({ proactive: false, simulateTyping: false, replyStyle: 'expressive' })
    expect(settingsPatch(updated, { proactive: true, simulateTyping: true, replyStyle: 'concise' }, false).settings)
      .toMatchObject({ proactive: true, simulateTyping: true, replyStyle: 'concise' })
  })

  it('persists language changes independently of provider setup', () => {
    const migrated = { ...defaults, onboarded: true }
    expect(settingsPatch(migrated, { language: 'es' }, false).settings).toEqual({ ...migrated, language: 'es' })
    expect(() => settingsPatch(defaults, { onboarded: true, language: 'es' }, false)).toThrow('autochat:invalidModel')
  })
})

describe('ollama sin clave', () => {
  it('saves and chats with a local server without a key or an OS keyring', async () => {
    storage.isEncryptionAvailable.mockReturnValue(false)
    const directory = mkdtempSync(join(tmpdir(), 'autochat-ollama-'))
    const seen: { url: string; headers: Record<string, unknown>; body: string }[] = []
    const server = createServer(async (request, response) => {
      let body = ''
      for await (const chunk of request) body += String(chunk)
      seen.push({ url: request.url ?? '', headers: { ...request.headers }, body })
      const reply = JSON.stringify({ messages: ['hola desde ollama'] })
      response.writeHead(200, { 'content-type': 'application/json' })
        .end(JSON.stringify({ message: { content: reply }, prompt_eval_count: 9, eval_count: 5 }))
    })
    try {
      await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
      const address = server.address()
      if (!address || typeof address === 'string') throw new Error('Sin puerto de prueba')
      const baseUrl = `http://127.0.0.1:${address.port}`
      const store = new Store(directory)
      const { settings, key } = settingsPatch(store.settings, { provider: 'ollama', baseUrl, model: 'llama3.2:latest', onboarded: true }, false)
      expect(key).toBeUndefined()
      expect(settings.credentials).toEqual({})
      store.saveSettings(settings)

      const reloaded = new Store(directory)
      expect(reloaded.settings).toMatchObject({ provider: 'ollama', baseUrl, model: 'llama3.2:latest', onboarded: true, credentials: {} })
      expect(activeCredential(reloaded.settings)).toBeUndefined()
      expect(resolveConnection(reloaded.settings, { baseUrl }, false).key).toBe('')
      expect(publicSettings(reloaded.settings, false).keyStorage).toEqual({})

      const prompt: Prompt = { system: 'persona', instruction: 'responde', messages: [{ id: 'one', text: 'hola', role: 'user', kind: 'user', ts: 1 }] }
      const draft = await createProvider(reloaded.settings, '', vi.fn(), false).draft(prompt, new AbortController().signal)
      expect(draft.messages).toEqual(['hola desde ollama'])
      expect(seen).toHaveLength(1)
      expect(seen[0].url).toBe('/api/chat')
      expect(seen[0].headers).not.toHaveProperty('authorization')
      expect(JSON.parse(seen[0].body)).toMatchObject({ model: 'llama3.2:latest', stream: false, format: 'json' })
    } finally { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); rmSync(directory, { recursive: true, force: true }) }
  })

  it('does not reuse another provider key or expose it to Ollama', () => {
    const openai = settingsPatch(defaults, { provider: 'openai-chat', model: 'fixture-model', apiKey: 'fixture-openai-key' }, false).settings
    const ollama = settingsPatch(openai, { provider: 'ollama', baseUrl: PROVIDERS.ollama.baseUrl, model: 'llama3.2:latest', onboarded: true }, false).settings
    expect(activeCredential(ollama)).toBeUndefined()
    expect(readSecret(ollama.credentials['openai-chat'])).toBe('fixture-openai-key')
    expect(publicSettings(ollama, false).keyStorage).toEqual({ 'openai-chat': { baseUrl: PROVIDERS['openai-chat'].baseUrl, status: 'encrypted' } })
    expect(resolveConnection(ollama, { baseUrl: PROVIDERS.ollama.baseUrl }, false).key).toBe('')
    expect(resolveConnection(openai, { baseUrl: PROVIDERS['openai-chat'].baseUrl }, false).key).toBe('fixture-openai-key')
  })
})
