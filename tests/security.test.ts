import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PROVIDERS } from '../src/shared/types'
import { activeCredential, publicSettings, readSecret, resolveConnection, settingsPatch } from '../src/main/security'
import { defaults } from '../src/main/store'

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
