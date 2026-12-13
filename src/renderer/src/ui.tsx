import { useEffect, useRef, type ReactNode } from 'react'
import type { Language } from '../../shared/types'
import { useText } from './i18n'

export function monogram(name: string): string { return [...name.trim()][0]?.toUpperCase() ?? '?' }

export function Postmark({ name }: { name: string }) {
  return <div className="postmark" aria-hidden="true">
    <svg viewBox="0 0 258 130" fill="none" role="presentation">
      <path d="M9 57c22-12 45 13 68 1s45 13 68 1m-136 12c22-12 45 13 68 1s45 13 68 1m-136 12c22-12 45 13 68 1s45 13 68 1" stroke="currentColor" strokeWidth="1.2" />
      <circle cx="185" cy="65" r="55" stroke="currentColor" strokeWidth="1.25" />
      <circle cx="185" cy="65" r="47" stroke="currentColor" strokeWidth=".8" strokeDasharray="2 3" />
      <path d="M184 23v12m-6-6h12m-6 67v12m-6-6h12m-51-37h10m70 0h10" stroke="currentColor" strokeLinecap="round" />
    </svg>
    <span>{monogram(name)}</span>
  </div>
}

export function Confirm({ title, children, label, cancel, confirm }: { title: string; children: ReactNode; label: string; cancel(): void; confirm(): void }) {
  const text = useText()
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => { ref.current?.showModal() }, [])
  return <dialog ref={ref} className="confirm" aria-labelledby="confirm-title" onCancel={event => { event.preventDefault(); cancel() }}>
    <h2 id="confirm-title">{title}</h2><div>{children}</div>
    <div className="confirm-actions"><button className="secondary" onClick={cancel} autoFocus>{text.cancel}</button><button className="primary" onClick={confirm}>{label}</button></div>
  </dialog>
}

export const formatTime = (timestamp: number, language: Language) => new Intl.DateTimeFormat(language, { hour: 'numeric', minute: '2-digit' }).format(timestamp)
export const formatDay = (timestamp: number, language: Language) => new Intl.DateTimeFormat(language, { weekday: 'long', day: 'numeric', month: 'long' }).format(timestamp)

export function LanguageSelect({ language, onChange, disabled = false }: { language: Language; onChange(value: Language): void; disabled?: boolean }) {
  const text = useText()
  return <label className="field language-select">{text.language}<select value={language} disabled={disabled} onChange={event => onChange(event.target.value === 'es' ? 'es' : 'en')}>
    <option value="en" lang="en">English</option><option value="es" lang="es">Español</option>
  </select></label>
}
