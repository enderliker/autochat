import { useEffect, useId, useState } from 'react'
import { normalizeBaseUrl } from '../../shared/providerUrl'
import { PROVIDERS, type ConnectionResult, type ModelListResult, type ProviderId, type SettingsView } from '../../shared/types'
import { useText } from './i18n'

export type RememberedEndpoints = Map<ProviderId, string>

const rememberedEndpoints: RememberedEndpoints = new Map()

export function baseUrlFor(provider: ProviderId, remembered: RememberedEndpoints, keyStorage: SettingsView['keyStorage']): string {
  return remembered.get(provider) ?? keyStorage[provider]?.baseUrl ?? PROVIDERS[provider].baseUrl
}

export function nextConnectionFields(
  current: { provider: ProviderId; baseUrl: string; model: string },
  saved: Pick<SettingsView, 'provider' | 'baseUrl' | 'model'>,
  next: ProviderId, remembered: RememberedEndpoints, keyStorage: SettingsView['keyStorage'],
) {
  remembered.set(current.provider, current.baseUrl)
  if (next === saved.provider) return { provider: next, baseUrl: saved.baseUrl, model: saved.model }
  return { provider: next, baseUrl: baseUrlFor(next, remembered, keyStorage), model: '' }
}

export function useConnection(settings: SettingsView) {
  const [config, setConfig] = useState({ provider: settings.provider, baseUrl: settings.baseUrl, model: settings.model })
  const [apiKey, setKey] = useState('')
  const [status, setStatus] = useState<ConnectionResult | null>(null)
  const [keyEditing, setKeyEditing] = useState(false)
  const [catalog, setCatalog] = useState<ModelListResult | 'loading' | null>(null)
  let base = ''
  try { base = normalizeBaseUrl(config.provider, config.baseUrl, settings.allowLocalEndpoint) } catch { base = '' }
  const stored = settings.keyStorage[config.provider]
  const keyStatus = stored?.baseUrl === base ? stored.status : undefined
  const enteredKey = apiKey.trim()
  const ollama = config.provider === 'ollama'
  const canList = ollama ? Boolean(base) : !keyEditing && Boolean(base && (enteredKey ? /^[!-~]{1,2000}$/u.test(enteredKey) : keyStatus === 'encrypted'))
  const provider = config.provider

  useEffect(() => {
    setCatalog(null)
    if (!canList) return
    let current = true
    const timer = window.setTimeout(() => {
      setCatalog('loading')
      void window.autochat.models({ provider, baseUrl: base, apiKey: provider === 'ollama' ? undefined : enteredKey })
        .catch(() => ({ ok: false, code: 'connectionFailed' } as const)).then(result => { if (current) setCatalog(result) })
    }, 300)
    return () => { current = false; window.clearTimeout(timer) }
  }, [base, canList, enteredKey, provider])

  function change(next: Partial<typeof config>) {
    if (next.baseUrl !== undefined) rememberedEndpoints.set(config.provider, next.baseUrl)
    setConfig(previous => ({ ...previous, ...next }))
    setStatus(null)
    if (next.provider !== undefined || next.baseUrl !== undefined) { setCatalog(null); setKey('') }
  }

  function select(provider: ProviderId) {
    change(nextConnectionFields(config, settings, provider, rememberedEndpoints, settings.keyStorage))
  }

  return {
    config, apiKey, keyStatus, status, change, select, setStatus, setKeyEditing,
    baseInvalid: Boolean(config.baseUrl.trim()) && !base, catalog: canList ? catalog : null, allowLocalEndpoint: settings.allowLocalEndpoint,
    setKey(value: string) { setKey(value); setStatus(null) },
    input: ollama ? { ...config } : { ...config, apiKey },
    changed: config.provider !== settings.provider || config.baseUrl !== settings.baseUrl || config.model !== settings.model || (!ollama && Boolean(apiKey.trim())),
    ready: ollama ? Boolean(config.model.trim() && base) : Boolean(config.model.trim() && base && (apiKey.trim() || keyStatus === 'encrypted')),
    clear() {
      rememberedEndpoints.set(config.provider, base || config.baseUrl)
      setConfig(previous => ({ ...previous,
        baseUrl: base || previous.baseUrl,
        model: previous.model.trim(),
      }))
      setKey(''); setStatus(null)
    },
  }
}

export function ConnectionFields({ connection }: { connection: ReturnType<typeof useConnection> }) {
  const { config, apiKey, keyStatus, status, change, select, allowLocalEndpoint, baseInvalid, catalog } = connection
  const text = useText()
  const ollama = config.provider === 'ollama'
  return <>
    <label className="field">{text.provider}<select value={config.provider} onChange={event => select(event.target.value as ProviderId)}>
      {Object.entries(PROVIDERS).map(([value, provider]) => <option key={value} value={value}>{provider.label}</option>)}
    </select></label>
    <label className="field">{text.endpoint}<input type="url" value={config.baseUrl} maxLength={500} aria-invalid={baseInvalid}
      onChange={event => change({ baseUrl: event.target.value })} />
      <span className={baseInvalid ? 'help invalid' : 'help'}>{baseInvalid ? text.invalidEndpoint : ollama ? text.ollamaEndpointHelp : text.endpointHelp}</span>
      {!ollama && allowLocalEndpoint && <span className="help">{text.localEndpoint}</span>}</label>
    {!ollama && <label className="field">{text.apiKey}<input autoComplete="off" value={apiKey} type="password" onFocus={() => connection.setKeyEditing(true)} onBlur={() => connection.setKeyEditing(false)}
      placeholder={keyStatus === 'encrypted' ? text.savedKey : text.enterKey} onChange={event => connection.setKey(event.target.value)} /></label>}
    {!ollama && keyStatus === 'unavailable' && <p className="notice error">{text.lockedKey}</p>}
    <ModelPicker value={config.model} catalog={catalog} onChange={model => change({ model })} />
    {status && <p role="status" className={status.ok ? 'notice' : 'notice error'}>{text[status.code]}</p>}
  </>
}

function ModelPicker({ value, catalog, onChange }: { value: string; catalog: ModelListResult | 'loading' | null; onChange(value: string): void }) {
  const text = useText()
  const inputId = useId()
  const listId = `${inputId}-models`
  const hintId = `${inputId}-hint`
  const [expanded, setExpanded] = useState(false)
  const [active, setActive] = useState(0)
  const query = value.trim().toLowerCase()
  const matches = catalog && catalog !== 'loading' && catalog.ok ? catalog.models.filter(model => model.toLowerCase().includes(query)) : []
  const options = [...matches.filter(model => model.toLowerCase().startsWith(query)), ...matches.filter(model => !model.toLowerCase().startsWith(query))].slice(0, 12)
  const open = expanded && options.length > 0
  const selected = Math.min(active, options.length - 1)
  const pick = (model: string) => { onChange(model); setExpanded(false); setActive(0) }
  const hint = catalog === 'loading' ? text.modelsLoading : catalog && !catalog.ok ? text[catalog.code] : open ? text.modelPickerHelp : text.modelHelp

  return <div className="field model-picker">
    <label htmlFor={inputId}>{text.model}</label>
    <div className="model-picker-anchor">
      <input id={inputId} role="combobox" aria-autocomplete="list" aria-expanded={open} aria-controls={open ? listId : undefined}
        aria-activedescendant={open ? `${listId}-${selected}` : undefined} aria-describedby={hintId} autoComplete="off" spellCheck={false} value={value} maxLength={120}
        onChange={event => { onChange(event.target.value); setExpanded(true); setActive(0) }} onFocus={() => { setExpanded(true); setActive(0) }} onBlur={() => setExpanded(false)}
        onClick={() => setExpanded(true)} onKeyDown={event => {
          if (event.nativeEvent.isComposing) return
          if (event.key === 'Escape' && open) { event.preventDefault(); setExpanded(false) }
          else if (options.length && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
            event.preventDefault()
            const next = !open ? 0 : (selected + (event.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length
            setExpanded(true); setActive(next)
            document.getElementById(`${listId}-${next}`)?.scrollIntoView({ block: 'nearest' })
          } else if (open && event.key === 'Enter') { event.preventDefault(); pick(options[selected]) }
          else if (open && event.key === 'Tab' && !event.shiftKey) { pick(options[0]) }
        }} />
      {open && <ul id={listId} className="model-options" role="listbox" aria-label={text.model}>
        {options.map((model, index) => <li key={model} id={`${listId}-${index}`} role="option" aria-selected={index === selected}
          onMouseDown={event => event.preventDefault()} onClick={() => pick(model)}>{model}</li>)}
      </ul>}
    </div>
    <span id={hintId} className="help" aria-live="polite">{hint}</span>
  </div>
}
