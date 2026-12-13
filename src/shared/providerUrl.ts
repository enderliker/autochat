import { appError } from './i18n'
import type { ProviderId } from './types'

export const isModelId = (value: unknown): value is string => typeof value === 'string' && /^[\w./:-]{1,120}$/u.test(value)

export function normalizeBaseUrl(provider: ProviderId, value: unknown, development: boolean): string {
  const invalid = () => appError('invalidEndpoint')
  if (typeof value !== 'string' || value.length > 500 || /[\s\\?#]/u.test(value.trim()) || !/^https?:\/\/[^/]+/iu.test(value.trim())) throw invalid()
  let url: URL
  try { url = new URL(value.trim()) } catch { throw invalid() }
  const local = development && url.protocol === 'http:' && url.hostname === 'localhost'
  if (url.protocol !== 'https:' && !local) throw invalid()
  if (url.username || url.password || /^[^/]+\/\/[^/]*@/u.test(value.trim())) throw invalid()
  const pathname = url.pathname.replace(/\/+$/u, '')
  if (/(?:\/messages|\/chat\/completions|\/responses(?:\/compact)?|\/models)$/u.test(pathname)) throw invalid()
  const basePath = provider === 'anthropic' ? pathname.replace(/\/v1$/u, '') : pathname === '/v1' ? '' : pathname
  return `${url.origin}${basePath}`
}
