import { safeStorage } from 'electron'
import { appError } from '../shared/i18n'
import { isModelId } from '../shared/providerUrl'
import { PROVIDERS, type ModelListInput, type SettingsInput, type SettingsView } from '../shared/types'
import { isProvider, normalizeBaseUrl } from './providers/config'
import type { Credential, SavedSecret, StoredSettings } from './store'

export function saveSecret(key: string): SavedSecret {
  try {
    if (safeStorage.isEncryptionAvailable() && (process.platform !== 'linux' || safeStorage.getSelectedStorageBackend() !== 'basic_text')) {
      return { mode: 'encrypted', data: safeStorage.encryptString(key).toString('base64') }
    }
  } catch { throw appError('encryptionUnavailable') }
  throw appError('encryptionUnavailable')
}

export function readSecret(secret: SavedSecret | undefined): string | undefined {
  if (!secret) return undefined
  try { return safeStorage.decryptString(Buffer.from(secret.data, 'base64')) } catch { return undefined }
}

export function activeCredential(settings: StoredSettings): Credential | undefined {
  if (settings.provider === 'ollama') return undefined
  const credential = settings.credentials[settings.provider]
  return credential?.baseUrl === settings.baseUrl ? credential : undefined
}

export function publicSettings(settings: StoredSettings, development: boolean): SettingsView {
  const { credentials, schemaVersion: _version, ...safe } = settings
  const keyStorage: SettingsView['keyStorage'] = {}
  for (const [provider, credential] of Object.entries(credentials)) {
    if (isProvider(provider) && provider !== 'ollama') keyStorage[provider] = { baseUrl: credential.baseUrl, status: readSecret(credential) ? credential.mode : 'unavailable' }
  }
  return { ...safe, keyStorage, allowLocalEndpoint: development }
}

export function resolveConnection(current: StoredSettings, input: ModelListInput, development: boolean) {
  if (!input || typeof input !== 'object') throw appError('invalidFields')
  const provider = input.provider === undefined ? current.provider : input.provider
  if (!isProvider(provider)) throw appError('invalidProvider')
  const fallback = provider === current.provider ? current.baseUrl : PROVIDERS[provider].baseUrl
  const baseUrl = normalizeBaseUrl(provider, input.baseUrl === undefined ? fallback : input.baseUrl, development)
  if (provider === 'ollama') return { provider, baseUrl, supplied: '', key: '' }
  const supplied = typeof input.apiKey === 'string' ? input.apiKey.trim() : ''
  if (supplied && (supplied.length > 2000 || !/^[!-~]+$/u.test(supplied))) throw appError('invalidKey')
  const credential = current.credentials[provider]
  const key = supplied || (credential?.baseUrl === baseUrl ? readSecret(credential) : undefined)
  return { provider, baseUrl, supplied, key }
}

export function settingsPatch(current: StoredSettings, input: SettingsInput, development: boolean, testing = false): { settings: StoredSettings; key?: string } {
  const { provider, baseUrl, supplied, key } = resolveConnection(current, input, development)
  const next = { ...current, provider, baseUrl, model: provider === current.provider ? current.model : '' }
  for (const [key, maximum] of [['name', 32], ['character', 160]] as const) {
    if (input[key] === undefined) continue
    if (typeof input[key] !== 'string' || !input[key].trim() || input[key].length > maximum || /[\p{Cc}\p{Cf}]/u.test(input[key])) throw appError('invalidFields')
    next[key] = input[key].trim()
  }
  if (input.model !== undefined) {
    if (typeof input.model !== 'string' || !isModelId(input.model.trim())) throw appError('invalidModel')
    next.model = input.model.trim()
  }
  if (input.language === 'en' || input.language === 'es') next.language = input.language
  if (input.gender !== undefined && ['ella', 'él', 'elle'].includes(input.gender)) next.gender = input.gender
  if (input.emotion !== undefined && ['realistic', 'soft', 'off'].includes(input.emotion)) next.emotion = input.emotion
  if (typeof input.pace === 'number' && Number.isInteger(input.pace) && input.pace >= 3 && input.pace <= 8) next.pace = input.pace
  if (typeof input.proactive === 'boolean') next.proactive = input.proactive
  if (typeof input.simulateTyping === 'boolean') next.simulateTyping = input.simulateTyping
  if (input.replyStyle === 'concise' || input.replyStyle === 'natural' || input.replyStyle === 'expressive') next.replyStyle = input.replyStyle
  for (const key of ['notifications', 'sound', 'autostart', 'startMinimized', 'closeToTray', 'onboarded'] as const) {
    if (typeof input[key] === 'boolean') next[key] = input[key]
  }
  const connectionChanged = supplied || !current.onboarded || next.provider !== current.provider || next.baseUrl !== current.baseUrl || next.model !== current.model
  if ((testing || (next.onboarded && connectionChanged)) && !next.model) throw appError('invalidModel')
  if (!testing && next.onboarded && connectionChanged && !key && next.provider !== 'ollama') throw appError('keyRequired')
  if (supplied && !testing && next.provider !== 'ollama') next.credentials = { ...next.credentials, [next.provider]: { ...saveSecret(supplied), baseUrl: next.baseUrl } }
  return { settings: next, key: key || undefined }
}
