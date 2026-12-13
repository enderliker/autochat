import { useState } from 'react'
import { DEFAULT_MODEL, PROVIDERS, TOKEN_HARBOR, type ConnectionResult, type ProviderId, type SettingsView } from '../../shared/types'

export function useConnection(settings: SettingsView) {
  const [config, setConfig] = useState({ provider: settings.provider, baseUrl: settings.baseUrl, model: settings.model })
  const [apiKey, setKey] = useState('')
  const [importKey, setImport] = useState(false)
  const [status, setStatus] = useState<ConnectionResult | null>(null)
  const base = config.baseUrl.trim().replace(/\/+$/u, '')
  const tokenHarbor = config.provider === 'anthropic' && (base === TOKEN_HARBOR || base === `${TOKEN_HARBOR}/v1`)
  const stored = settings.keyStorage[config.provider]
  const keyStatus = stored?.baseUrl === base ? stored.status : undefined
  const canImport = tokenHarbor && settings.canImport

  function change(next: Partial<typeof config>) {
    setConfig(previous => ({ ...previous, ...next }))
    setStatus(null)
    if (next.provider !== undefined || next.baseUrl !== undefined) { setKey(''); setImport(false) }
  }

  function select(provider: ProviderId) {
    change(provider === settings.provider ? { provider, baseUrl: settings.baseUrl, model: settings.model }
      : { provider, baseUrl: settings.keyStorage[provider]?.baseUrl ?? PROVIDERS[provider].baseUrl, model: '' })
  }

  return {
    config, apiKey, importKey, tokenHarbor, keyStatus, canImport, status, change, select, setStatus,
    setImport(value: boolean) { setImport(value); setKey(''); setStatus(null) },
    setKey(value: string) { setKey(value); setStatus(null) },
    input: { ...config, apiKey, importKey: canImport && importKey },
    changed: config.provider !== settings.provider || config.baseUrl !== settings.baseUrl || config.model !== settings.model || Boolean(apiKey.trim()) || importKey,
    ready: Boolean(config.model.trim() && base && (apiKey.trim() || (canImport && importKey) || keyStatus === 'encrypted' || keyStatus === 'local')),
    clear() {
      setConfig(previous => ({ ...previous, baseUrl: new URL(previous.baseUrl.trim()).href.replace(/\/+$/u, ''), model: previous.model.trim() }))
      setKey(''); setImport(false); setStatus(null)
    },
  }
}

export function ConnectionFields({ connection }: { connection: ReturnType<typeof useConnection> }) {
  const { config, apiKey, importKey, tokenHarbor, keyStatus, canImport, status, change, select } = connection
  return <>
    <label className="field">Proveedor<select value={config.provider} onChange={event => select(event.target.value as ProviderId)}>
      {Object.entries(PROVIDERS).map(([value, provider]) => <option key={value} value={value}>{provider.label}</option>)}
    </select></label>
    <label className="field">URL base<input type="url" value={config.baseUrl} maxLength={500} required onChange={event => change({ baseUrl: event.target.value })} />
      <span className="help">No incluyas la ruta de la operación, como /v1/messages.</span></label>
    {config.provider === 'anthropic' && <button className="text-button" type="button" onClick={() => change(tokenHarbor
      ? { baseUrl: PROVIDERS.anthropic.baseUrl, model: '' } : { baseUrl: TOKEN_HARBOR, model: DEFAULT_MODEL })}>
      {tokenHarbor ? 'Usar la URL de Anthropic' : 'Usar el perfil de TokenHarbor'}</button>}
    <label className="field">Modelo<input value={config.model} maxLength={120} required onChange={event => change({ model: event.target.value })} /></label>
    <label className="field">Clave de API<input autoComplete="off" value={apiKey} type="password" disabled={importKey}
      placeholder={keyStatus === 'encrypted' || keyStatus === 'local' ? 'Usar la clave guardada' : 'Introduce una clave'} onChange={event => connection.setKey(event.target.value)} /></label>
    {canImport && <label className="switch"><span>Importar la clave de TokenHarbor de LiteLLM</span>
      <input type="checkbox" checked={importKey} onChange={event => connection.setImport(event.target.checked)} /></label>}
    {keyStatus === 'local' && <p className="notice">Esta clave se guardó sin cifrar en v0.1. Desbloquea el llavero para cifrarla.</p>}
    {keyStatus === 'unavailable' && <p className="notice error">No se pudo abrir la clave guardada. Desbloquea el llavero o reemplázala.</p>}
    {status && <p role="status" className={status.ok ? 'notice' : 'notice error'}>{status.message}</p>}
  </>
}
