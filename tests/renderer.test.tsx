import { describe, expect, it } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ChatView } from '../src/renderer/src/ChatView'
import { strings } from '../src/renderer/src/i18n'
import { useChat } from '../src/renderer/src/store'
import { defaults } from '../src/main/store'
import type { Snapshot } from '../src/shared/types'

function snapshot(language: 'en' | 'es' = 'en'): Snapshot {
  return {
    settings: { ...defaults, language, keyStorage: {}, allowLocalEndpoint: false }, messages: [],
    relationship: { phase: 'warm', block: { active: false }, events: [], grievances: [], memory: { facts: [], episodes: [] }, blockedTopics: [], threads: [] },
    typing: false, offline: false, connected: true, paused: false, muteUntil: null, nextImpulseAt: null, retryMessageId: null,
  }
}

describe('renderer essentials', () => {
  it('renders an accessible transcript and verifies Spanish UI copy is present', () => {
    const state = snapshot()
    state.messages = [{ id: 'one', role: 'assistant', kind: 'reply', text: 'Hello', ts: 1 }]
    useChat.setState({ snapshot: state })
    const markup = renderToStaticMarkup(createElement(ChatView, { snapshot: state }))
    expect(markup).toContain('role="log"')
    expect(markup).toContain('aria-label="Write to Vera…"')
    expect(markup).toContain('Enter to send')
    expect(strings.es.messagePlaceholder).toContain('Escríbele a {name}')
    expect(strings.es.enterHint).toContain('Mayús+Enter')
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
})
