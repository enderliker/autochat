import { appError } from './i18n'
import type { ProviderId } from './types'

export const isModelId = (value: unknown): value is string => typeof value === 'string' && /^[\w./:-]{1,120}$/u.test(value)

export function normalizeBaseUrl(provider: ProviderId, value: unknown, development: boolean): string {
  const invalid = () => appError('invalidEndpoint')
  if (typeof value !== 'string' || value.length > 500 || /[\s\\?#]/u.test(value.trim()) || !/^https?:\/\/[^/]+/iu.test(value.trim())) throw invalid()
  let url: URL
  try { url = new URL(value.trim()) } catch { throw invalid() }
  const ollama = provider === 'ollama'
  const loopback = ['localhost', '127.0.0.1', '[::1]', '::1'].includes(url.hostname)
  const local = url.protocol === 'http:' && ((development && url.hostname === 'localhost') || (ollama && loopback))
  if (url.protocol !== 'https:' && !local) throw invalid()
  if (url.username || url.password || /^[^/]+\/\/[^/]*@/u.test(value.trim())) throw invalid()
  let pathname = url.pathname.replace(/\/+$/u, '')
  if (ollama) {
    let previous = ''
    while (previous !== pathname) {
      previous = pathname
      pathname = pathname.replace(/\/(?:api\/(?:chat|tags|generate)|api|v1)$/u, '')
    }
  }
  if (/(?:\/messages|\/chat\/completions|\/responses(?:\/compact)?|\/models)$/u.test(pathname)) throw invalid()
  const basePath = ollama ? pathname : provider === 'anthropic' ? pathname.replace(/\/v1$/u, '') : pathname === '/v1' ? '' : pathname
  if (ollama && url.hostname === 'localhost') return `${url.protocol}//127.0.0.1${url.port ? `:${url.port}` : ''}${basePath}`
  return `${url.origin}${basePath}`
}
