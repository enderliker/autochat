import { beforeEach, describe, expect, it, vi } from 'vitest'
import { TOKEN_HARBOR } from '../src/shared/types'
import { activeCredential, encryptLegacyCredentials, publicSettings, readSecret, settingsPatch } from '../src/main/security'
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
    const anthropic = settingsPatch(defaults, { apiKey: 'fake-tokenharbor' }, false).settings
    const openai = settingsPatch(anthropic, { provider: 'openai-chat', baseUrl: 'https://openai.example', model: 'fixture-model', apiKey: 'fake-openai' }, false).settings
    expect(readSecret(activeCredential(openai))).toBe('fake-openai')
    expect(readSecret(openai.credentials.anthropic)).toBe('fake-tokenharbor')
    expect(JSON.stringify(publicSettings(openai, true))).not.toMatch(/fake-openai|fake-tokenharbor|"credentials"/)
    expect(settingsPatch(openai, { baseUrl: 'https://another.example' }, false, true).key).toBeUndefined()
    expect(() => settingsPatch(openai, { importKey: true }, false, true)).toThrow('solo se importa para TokenHarbor')
    expect(settingsPatch(openai, { provider: 'anthropic', baseUrl: TOKEN_HARBOR }, false, true).key).toBe('fake-tokenharbor')
  })

  it('sin llavero no escribe nuevas claves en texto plano y puede probarlas sin guardarlas', () => {
    storage.isEncryptionAvailable.mockReturnValue(false)
    expect(() => settingsPatch(defaults, { apiKey: 'fake-key' }, false)).toThrow('No se pudo cifrar')
    expect(settingsPatch(defaults, { apiKey: 'fake-key' }, false, true)).toEqual({ settings: defaults, key: 'fake-key' })
  })

  it('actualiza la clave local heredada en cuanto el llavero está disponible', () => {
    const legacy = { ...defaults, credentials: { anthropic: { mode: 'local' as const, baseUrl: TOKEN_HARBOR, data: 'fake-legacy' } } }
    storage.isEncryptionAvailable.mockReturnValue(false)
    expect(encryptLegacyCredentials(legacy)).toBe(legacy)
    storage.isEncryptionAvailable.mockReturnValue(true)
    const migrated = encryptLegacyCredentials(legacy)
    expect(migrated.credentials.anthropic?.mode).toBe('encrypted')
    expect(readSecret(activeCredential(migrated))).toBe('fake-legacy')
  })
})
