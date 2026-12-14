import { describe, expect, it, vi } from 'vitest'

const locale = vi.hoisted(() => ({ language: 'en' as 'en' | 'es' }))
vi.mock('../src/renderer/src/i18n', async importOriginal => {
  const actual = await importOriginal<typeof import('../src/renderer/src/i18n')>()
  return { ...actual, useText: () => actual.strings[locale.language] }
})
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ChatView } from '../src/renderer/src/ChatView'
import { ConnectionFields, useConnection } from '../src/renderer/src/ConnectionFields'
import { strings } from '../src/renderer/src/i18n'
import { useChat } from '../src/renderer/src/store'
import { defaults } from '../src/main/store'
import { PROVIDERS, type SettingsView, type Snapshot } from '../src/shared/types'

function snapshot(language: 'en' | 'es' = 'en'): Snapshot {
  return {
    settings: { ...defaults, language, keyStorage: {}, allowLocalEndpoint: false }, messages: [],
    relationship: { phase: 'warm', block: { active: false }, events: [], grievances: [], memory: { facts: [], episodes: [] }, blockedTopics: [], threads: [] },
    typing: false, offline: false, connected: true, paused: false, muteUntil: null, nextImpulseAt: null, retryMessageId: null,
  }
}

function Connection({ settings }: { settings: SettingsView }) {
  return <ConnectionFields connection={useConnection(settings)} />
}

describe('renderer essentials', () => {
  it('renders the accessible chat composer in Spanish', () => {
    const state = snapshot('es')
    state.messages = [{ id: 'one', role: 'assistant', kind: 'reply', text: 'Hola', ts: 1 }]
    locale.language = 'es'
    try {
      const markup = renderToStaticMarkup(createElement(ChatView, { snapshot: state }))
      expect(markup).toContain('role="log"')
      expect(markup).toContain('aria-label="Escríbele a Vera…"')
      expect(markup).toContain('Enter para enviar')
      expect(strings.es.messagePlaceholder).toContain('Escríbele a {name}')
    } finally { locale.language = 'en' }
  })

  it('renders messages as text in the transcript, not as markup', () => {
    const state = snapshot()
    state.messages = [{ id: 'one', role: 'assistant', kind: 'reply', text: '<b>hello</b>', ts: 1 }]
    useChat.setState({ snapshot: state })
    const markup = renderToStaticMarkup(createElement(ChatView, { snapshot: state }))
    expect(markup).toContain('&lt;b&gt;hello&lt;/b&gt;')
    expect(markup).not.toContain('<b>hello</b>')
    expect(markup).toContain('role="log"')
  })

  it('hides the API key field for Ollama and keeps it for key-based providers', () => {
    const settings = snapshot().settings
    const ollama = renderToStaticMarkup(<Connection settings={{ ...settings, provider: 'ollama', baseUrl: PROVIDERS.ollama.baseUrl }} />)
    expect(ollama).toContain('Ollama')
    expect(ollama).not.toContain('API key<input')
    expect(ollama).not.toContain('Enter an API key')
    expect(ollama).not.toContain('type="password"')
    expect(ollama).toContain('Ollama runs locally')
    expect(ollama).not.toContain('HTTP on localhost')
    const openai = renderToStaticMarkup(<Connection settings={{ ...settings, provider: 'openai-chat', baseUrl: PROVIDERS['openai-chat'].baseUrl }} />)
    expect(openai).toContain('API key')
    expect(openai).toContain('type="password"')
  })
})
