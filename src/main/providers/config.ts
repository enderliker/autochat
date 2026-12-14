import { normalizeBaseUrl } from '../../shared/providerUrl'
import type { ProviderId } from '../../shared/types'
import { PROVIDERS } from '../../shared/types'
export { normalizeBaseUrl } from '../../shared/providerUrl'

export function isProvider(value: unknown): value is ProviderId {
  return typeof value === 'string' && Object.hasOwn(PROVIDERS, value)
}

export function apiEndpoint(provider: ProviderId, baseUrl: string, resource: string, development: boolean): string {
  const base = normalizeBaseUrl(provider, baseUrl, development)
  if (provider === 'ollama') return `${base}/api/${resource}`
  const version = provider === 'anthropic' || new URL(base).pathname === '/' ? '/v1' : ''
  return `${base}${version}/${resource}`
}
