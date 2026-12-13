import { PROVIDERS, TOKEN_HARBOR, type ProviderId } from '../../shared/types'

export function isProvider(value: unknown): value is ProviderId {
  return typeof value === 'string' && Object.hasOwn(PROVIDERS, value)
}

export function normalizeBaseUrl(value: unknown, development: boolean): string {
  const invalid = () => new Error('Usa una URL base HTTPS sin credenciales, parámetros ni fragmentos.')
  if (typeof value !== 'string' || value.length > 500 || /[\s\\?#]/u.test(value.trim()) || !/^https?:\/\/[^/]+/iu.test(value.trim())) throw invalid()
  let url: URL
  try { url = new URL(value.trim()) } catch { throw invalid() }
  const local = development && url.protocol === 'http:' && url.hostname === 'localhost'
  if ((!local && url.protocol !== 'https:') || url.username || url.password || /^[^/]+\/\/[^/]*@/u.test(value.trim())) throw invalid()
  return url.href.replace(/\/+$/u, '')
}

export function isTokenHarbor(provider: ProviderId, baseUrl: string): boolean {
  return provider === 'anthropic' && (baseUrl === TOKEN_HARBOR || baseUrl === `${TOKEN_HARBOR}/v1`)
}

export function apiEndpoint(baseUrl: string, resource: string, development: boolean): string {
  const base = normalizeBaseUrl(baseUrl, development)
  return `${base}${new URL(base).pathname.endsWith('/v1') ? '' : '/v1'}/${resource}`
}
