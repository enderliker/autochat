import { safeStorage } from 'electron'
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { SettingsInput, SettingsView } from '../shared/types'
import { isProvider, isTokenHarbor, normalizeBaseUrl } from './providers/config'
import type { Credential, SavedSecret, StoredSettings } from './store'

export function importedKey(): string | undefined {
  const paths = new Set([join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'litellm', 'env'), join(homedir(), '.config', 'litellm', 'env')])
  for (const path of paths) {
    try {
      const contents = readFileSync(path, 'utf8')
      const match = contents.match(/^\s*(?:export\s+)?TOKENHARBOR_API_KEY\s*=\s*(?:"([^"\r\n]*)"|'([^'\r\n]*)'|([^\s#]+))/mu)
      const key = match?.slice(1).find(Boolean)?.trim()
      if (key && key.length <= 2000) return key
    } catch { continue }
  }
}

export function saveSecret(key: string): SavedSecret {
  try {
    if (safeStorage.isEncryptionAvailable() && (process.platform !== 'linux' || safeStorage.getSelectedStorageBackend() !== 'basic_text')) {
      return { mode: 'encrypted', data: safeStorage.encryptString(key).toString('base64') }
    }
  } catch { throw new Error('No se pudo cifrar la clave. Desbloquea el llavero del sistema.') }
  throw new Error('No se pudo cifrar la clave. Desbloquea el llavero del sistema.')
}

export function readSecret(secret: SavedSecret | undefined): string | undefined {
  if (!secret) return undefined
  if (secret.mode === 'local') return secret.data
  try { return safeStorage.decryptString(Buffer.from(secret.data, 'base64')) } catch { return undefined }
}

export function activeCredential(settings: StoredSettings): Credential | undefined {
  const credential = settings.credentials[settings.provider]
  return credential?.baseUrl === settings.baseUrl ? credential : undefined
}

export function publicSettings(settings: StoredSettings, canImport: boolean): SettingsView {
  const { credentials, schemaVersion: _version, ...safe } = settings
  const keyStorage: SettingsView['keyStorage'] = {}
  for (const [provider, credential] of Object.entries(credentials)) {
    if (isProvider(provider)) keyStorage[provider] = { baseUrl: credential.baseUrl, status: readSecret(credential) ? credential.mode : 'unavailable' }
  }
  return { ...safe, keyStorage, canImport }
}

export function settingsPatch(current: StoredSettings, input: SettingsInput, development: boolean, testing = false): { settings: StoredSettings; key?: string } {
  if (!input || typeof input !== 'object') throw new Error('Ajustes no válidos')
  const next = { ...current }
  if (input.provider !== undefined) {
    if (!isProvider(input.provider)) throw new Error('El proveedor no es válido.')
    if (input.provider !== current.provider && input.baseUrl === undefined) throw new Error('Indica la URL base del proveedor.')
    next.provider = input.provider
  }
  next.baseUrl = normalizeBaseUrl(input.baseUrl === undefined ? next.baseUrl : input.baseUrl, development)
  for (const [key, maximum] of [['name', 32], ['character', 160], ['model', 120]] as const) {
    if (input[key] === undefined) continue
    if (typeof input[key] !== 'string' || !input[key].trim() || input[key].length > maximum || /[\p{Cc}\p{Cf}]/u.test(input[key])) throw new Error('Revisa los campos de texto.')
    next[key] = input[key].trim()
  }
  if (!/^[\w./:-]+$/u.test(next.model)) throw new Error('El identificador del modelo no es válido.')
  if (input.gender !== undefined && ['ella', 'él', 'elle'].includes(input.gender)) next.gender = input.gender
  if (input.emotion !== undefined && ['realistic', 'soft', 'off'].includes(input.emotion)) next.emotion = input.emotion
  if (typeof input.pace === 'number' && Number.isInteger(input.pace) && input.pace >= 3 && input.pace <= 8) next.pace = input.pace
  for (const key of ['notifications', 'sound', 'autostart', 'startMinimized', 'closeToTray', 'onboarded'] as const) {
    if (typeof input[key] === 'boolean') next[key] = input[key]
  }
  const manual = typeof input.apiKey === 'string' ? input.apiKey.trim() : ''
  if (input.importKey === true && !isTokenHarbor(next.provider, next.baseUrl)) throw new Error('La clave de LiteLLM solo se importa para TokenHarbor.')
  const supplied = manual || (input.importKey === true ? importedKey() : undefined)
  if (input.importKey === true && !supplied) throw new Error('No se encontró la clave de TokenHarbor en LiteLLM.')
  if (supplied && (supplied.length > 2000 || !/^[!-~]+$/u.test(supplied))) throw new Error('La clave de API no es válida.')
  const key = supplied || readSecret(activeCredential(next))
  if (supplied && !testing) next.credentials = { ...next.credentials, [next.provider]: { ...saveSecret(supplied), baseUrl: next.baseUrl } }
  if (!testing && next.onboarded && !key && (!current.onboarded || next.provider !== current.provider || next.baseUrl !== current.baseUrl || next.model !== current.model)) {
    throw new Error('Añade una clave disponible para este proveedor y URL.')
  }
  return { settings: next, key }
}

export function encryptLegacyCredentials(settings: StoredSettings): StoredSettings {
  const credentials = { ...settings.credentials }
  for (const [provider, credential] of Object.entries(credentials)) {
    if (!isProvider(provider) || credential.mode !== 'local') continue
    try { credentials[provider] = { ...saveSecret(credential.data), baseUrl: credential.baseUrl } } catch { continue }
  }
  return Object.keys(credentials).some(provider => isProvider(provider) && credentials[provider] !== settings.credentials[provider])
    ? { ...settings, credentials } : settings
}
