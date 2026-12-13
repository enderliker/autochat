import { useState, type FormEvent } from 'react'
import { ArrowLeft, ArrowRight, Check } from 'lucide-react'
import { DEFAULT_CHARACTER, type Gender, type SettingsInput, type SettingsView } from '../../shared/types'
import { ConnectionFields, useConnection } from './ConnectionFields'
import { interpolate, useText } from './i18n'
import { action } from './store'
import { LanguageSelect, Postmark } from './ui'

export function Onboarding({ settings }: { settings: SettingsView }) {
  const [step, setStep] = useState(0)
  const [name, setName] = useState(settings.name)
  const [gender, setGender] = useState<Gender>(settings.gender)
  const [character, setCharacter] = useState<string | null>(settings.character === DEFAULT_CHARACTER ? null : settings.character)
  const connection = useConnection(settings)
  const [busy, setBusy] = useState(false)
  const text = useText()
  const titles = [text.setupName, text.setupStyle, text.setupConnect]
  const descriptions = [text.setupNameCopy, text.setupStyleCopy, text.setupConnectCopy]
  const personalities = [text.curious, text.direct, text.warmStyle]
  const pronouns = { ella: text.she, él: text.he, elle: text.they }
  const traits = character ?? text.curious
  const input: SettingsInput = { name, gender, character: traits, ...connection.input }
  const { status, ready } = connection

  async function finish(test: boolean) {
    if (busy || !ready) return
    setBusy(true)
    if (test && !status?.ok) {
      const result = await window.autochat.test(input).catch(() => ({ ok: false, code: 'connectionFailed' } as const))
      connection.setStatus(result)
      if (!result.ok) { setBusy(false); return }
    }
    await action(() => window.autochat.save({ ...input, onboarded: true }))
    setBusy(false)
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (step < 2) { setStep(step + 1); return }
    await finish(true)
  }

  return <main className="onboarding scroll-pane">
    <div className="onboard-top"><span className="wordmark">AutoChat</span>
      <LanguageSelect language={settings.language} disabled={busy} onChange={language => void action(() => window.autochat.save({ language }))} /></div>
    <div className="onboard-grid">
      <div className="onboard-intro"><Postmark name={name} /><h1>{titles[step]}</h1><p className="intro">{descriptions[step]}</p></div>
      <form key={step} onSubmit={event => void submit(event)}>
        <p className="step-count" aria-label={interpolate(text.step, { current: step + 1 })}>{step + 1} / 3</p>
        {step === 0 && <><label className="field">{text.name}<input name="name" value={name} onChange={event => setName(event.target.value)} maxLength={32} required /></label>
          <fieldset className="choices"><legend>{text.pronouns}</legend>{(['ella', 'él', 'elle'] as const).map(item => <label key={item}>
            <input type="radio" name="gender" checked={gender === item} onChange={() => setGender(item)} /><span>{pronouns[item]}</span></label>)}</fieldset></>}
        {step === 1 && <><div className="personality-options" aria-label={text.suggestedStyles}>{personalities.map(item => <button type="button" key={item}
          aria-pressed={traits === item} onClick={() => setCharacter(item)}>{item}{traits === item && <Check size={15} />}</button>)}</div>
          <label className="field">{text.traits}<textarea rows={2} value={traits} maxLength={160} required onChange={event => setCharacter(event.target.value)} /></label></>}
        {step === 2 && <fieldset disabled={busy}><ConnectionFields connection={connection} /></fieldset>}
        <div className="onboard-actions">
          {step > 0 && <button className="icon-button" title={text.previous} aria-label={text.previous} type="button" disabled={busy} onClick={() => setStep(step - 1)}><ArrowLeft size={19} /></button>}
          <button className="primary" type="submit" disabled={busy || (step === 2 && !ready) || (step === 0 && !name.trim()) || (step === 1 && !traits.trim())}>
            {step === 2 ? (busy ? text.connecting : text.testOpen) : text.next}<ArrowRight size={17} /></button>
        </div>
        {step === 2 && !status?.ok && <button className="text-button skip" type="button" disabled={busy || !ready} onClick={() => void finish(false)}>{text.skipTest}</button>}
      </form>
    </div>
    <p className="local-note">{text.setupFooter}</p>
  </main>
}
