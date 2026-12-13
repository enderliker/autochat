import { create } from 'zustand'
import type { AutoChatBridge, Snapshot } from '../../shared/types'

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
  const safe = ['Revisa los campos de texto.', 'El identificador del modelo no es válido.', 'No se encontró la clave de TokenHarbor en LiteLLM.',
    'La clave de LiteLLM solo se importa para TokenHarbor.', 'La clave de API no es válida.', 'Añade una clave disponible para este proveedor y URL.',
    'Usa una URL base HTTPS sin credenciales, parámetros ni fragmentos.', 'No se pudo cifrar la clave. Desbloquea el llavero del sistema.',
    'Escribe un recuerdo válido.', 'Escribe un tema de al menos tres caracteres.']
  return safe.find(text => message.endsWith(text)) ?? 'No se pudo completar la acción. Inténtalo otra vez.'
}

export async function action(task: () => Promise<unknown>, success = ''): Promise<boolean> {
  const { setError, setAlert } = useChat.getState()
  setError('')
  setAlert('')
  try { await task(); if (success) setAlert(success); return true }
  catch (error) { setError(errorMessage(error)); return false }
}
