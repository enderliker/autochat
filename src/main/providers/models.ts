import { isModelId } from '../../shared/providerUrl'
import type { ModelListResult, Preferences } from '../../shared/types'
import { apiEndpoint } from './config'
import { readJsonBounded } from './http'
import { protocols } from './protocols'

type ModelPage = { data?: { id?: unknown }[]; has_more?: boolean; last_id?: string }
type OllamaTags = { models?: { name?: unknown; model?: unknown }[] }

export async function listModels(config: Pick<Preferences, 'provider' | 'baseUrl'>, key: string, development: boolean, signal: AbortSignal): Promise<ModelListResult> {
  const ollama = config.provider === 'ollama'
  const url = new URL(apiEndpoint(config.provider, config.baseUrl, ollama ? 'tags' : 'models', development))
  const timeout = AbortSignal.timeout(15_000)
  const requestSignal = AbortSignal.any([signal, timeout])
  let headers = protocols[config.provider].headers(key)
  const models = new Set<string>()
  const cursors = new Set<string>()
  let responded = false
  const get = () => fetch(url, { method: 'GET', headers, signal: requestSignal, redirect: 'error' })

  try {
    for (let page = 0; page < 8; page++) {
      let response = await get()
      responded = true
      if (page === 0 && config.provider === 'anthropic' && [401, 403].includes(response.status)) {
        await response.body?.cancel()
        headers = { authorization: `Bearer ${key}`, 'anthropic-version': headers['anthropic-version'] }
        response = await get()
      }
      if (!response.ok) {
        await response.body?.cancel()
        if (models.size) break
        return { ok: false, code: [401, 403].includes(response.status) ? 'keyRejected' : response.status === 429 ? 'rateLimited' : 'modelsUnavailable' }
      }
      if (ollama) {
        const payload = await readJsonBounded<OllamaTags>(response, 8 * 1024 * 1024)
        if (!Array.isArray(payload?.models)) break
        for (const model of payload.models.slice(0, 1000)) {
          const id = typeof model?.name === 'string' ? model.name : typeof model?.model === 'string' ? model.model : undefined
          if (isModelId(id) && (!key || !id.includes(key))) models.add(id)
        }
        break
      }
      const payload = await readJsonBounded<ModelPage>(response, 8 * 1024 * 1024)
      if (!Array.isArray(payload?.data)) break
      for (const model of payload.data.slice(0, 1000)) if (isModelId(model?.id) && (!key || !model.id.includes(key))) models.add(model.id)
      const cursor = payload.last_id
      if (models.size >= 1000 || config.provider !== 'anthropic' || !payload.has_more || !isModelId(cursor) || (Boolean(key) && cursor.includes(key)) || cursors.has(cursor)) break
      cursors.add(cursor)
      url.searchParams.set('after_id', cursor)
    }
  } catch {
    if (ollama) {
      if (models.size) return { ok: true, models: [...models].slice(0, 1000) }
      if (signal.aborted) return { ok: false, code: 'connectionFailed' }
      if (timeout.aborted) return { ok: false, code: 'ollamaTimeout' }
      return { ok: false, code: responded ? 'modelsUnavailable' : 'ollamaNotRunning' }
    } else if (!models.size || signal.aborted) return { ok: false, code: 'connectionFailed' }
  }
  if (models.size) return { ok: true, models: [...models].slice(0, 1000) }
  return { ok: false, code: ollama ? 'ollamaNoModels' : 'modelsUnavailable' }
}
