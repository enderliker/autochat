import { create } from 'zustand'
import type { AutoChatBridge, Snapshot } from '../../shared/types'
import { errors, type ErrorCode } from '../../shared/i18n'

declare global { interface Window { autochat: AutoChatBridge } }

type View = 'chat' | 'relationship' | 'settings'

export const useChat = create<{ snapshot: Snapshot | null; view: View; draft: string; error: string; alert: string;
  setSnapshot(snapshot: Snapshot): void; setView(view: View): void; setDraft(draft: string): void; setError(error: string): void; setAlert(alert: string): void
}>(set => ({
  snapshot: null, view: 'chat', draft: '', error: '', alert: '',
  setSnapshot: snapshot => set({ snapshot }), setView: view => set({ view, alert: '' }), setDraft: draft => set({ draft }),
  setError: error => set({ error }), setAlert: alert => set({ alert }),
}))

export function errorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : ''
  const language = useChat.getState().snapshot?.settings.language ?? 'en'
  const code = message.match(/autochat:(\w+)$/u)?.[1] as ErrorCode | undefined
  return code && Object.hasOwn(errors[language], code) ? errors[language][code] : errors[language].failed
}

export async function action(task: () => Promise<unknown>, success = ''): Promise<boolean> {
  const { setError, setAlert } = useChat.getState()
  setError('')
  setAlert('')
  try { await task(); if (success) setAlert(success); return true }
  catch (error) { setError(errorMessage(error)); return false }
}
