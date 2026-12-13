import { useState, type FormEvent } from 'react'
import { ArrowLeft, ArrowRight, Check } from 'lucide-react'
import type { Gender, SettingsInput, SettingsView } from '../../shared/types'
import { ConnectionFields, useConnection } from './ConnectionFields'
import { action } from './store'
import { Postmark } from './ui'

const personalities = ['Curiosa, tranquila y un poco irónica', 'Directa, reservada y con humor seco', 'Cálida, expresiva y ocurrente']
const titles = ['Alguien al otro lado.', 'Dale su manera de hablar.', 'Una última cosa.']
const descriptions = ['No tienes que escribir primero. Elige cómo se llama la persona con la que vas a conversar.',
  'Estos rasgos orientan cómo escribe y qué comparte. Puedes cambiarlos más adelante.',
  'El historial se guarda en este equipo. El proveedor que elijas recibe contexto del chat para redactar mensajes.']

export function Onboarding({ settings }: { settings: SettingsView }) {
  const [step, setStep] = useState(0)
  const [name, setName] = useState(settings.name)
  const [gender, setGender] = useState<Gender>(settings.gender)
  const [character, setCharacter] = useState(settings.character)
  const connection = useConnection(settings)
  const [busy, setBusy] = useState(false)
  const input: SettingsInput = { name, gender, character, ...connection.input }
  const { status, ready: canConnect } = connection

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (step < 2) { setStep(step + 1); return }
    if (busy || !canConnect) return
    setBusy(true)
    if (!status?.ok) {
      const result = await window.autochat.test(input).catch(() => ({ ok: false, message: 'No se pudo probar la conexión.' }))
      connection.setStatus(result)
      if (!result.ok) { setBusy(false); return }
    }
    await action(() => window.autochat.save({ ...input, onboarded: true }))
    setBusy(false)
  }

  return <main className="onboarding scroll-pane">
    <div className="onboard-top"><span className="wordmark">AutoChat</span><span className="step-count" aria-label={`Paso ${step + 1} de 3`}>{step + 1} / 3</span></div>
    <Postmark name={name} />
    <h1>{titles[step]}</h1><p className="intro">{descriptions[step]}</p>
    <form key={step} onSubmit={event => void submit(event)}>
      {step === 0 && <><label className="field">Nombre<input name="name" value={name} onChange={event => setName(event.target.value)} maxLength={32} required /></label>
        <fieldset className="choices"><legend>Pronombre</legend>{(['ella', 'él', 'elle'] as const).map(item => <label key={item}><input type="radio" name="gender" checked={gender === item} onChange={() => setGender(item)} /><span>{item}</span></label>)}</fieldset>
      </>}
      {step === 1 && <><div className="personality-options" aria-label="Estilos sugeridos">{personalities.map(item => <button type="button" key={item} aria-pressed={character === item} onClick={() => setCharacter(item)}>{item}{character === item && <Check size={15} />}</button>)}</div>
        <label className="field">Rasgos<textarea rows={2} value={character} maxLength={160} required onChange={event => setCharacter(event.target.value)} /></label></>}
      {step === 2 && <fieldset className="settings-fields" disabled={busy}><ConnectionFields connection={connection} /></fieldset>}
      <div className="onboard-actions">
        {step > 0 && <button className="icon-button" title="Anterior" aria-label="Anterior" type="button" disabled={busy} onClick={() => setStep(step - 1)}><ArrowLeft size={19} /></button>}
        <button className="primary" type="submit" disabled={busy || (step === 2 && !canConnect) || (step === 0 && !name.trim()) || (step === 1 && !character.trim())}>
          {step === 2 ? (busy ? 'Conectando…' : 'Probar y abrir el chat') : 'Continuar'}<ArrowRight size={17} />
        </button>
      </div>
      {step === 2 && !status?.ok && <button className="text-button skip" type="button" disabled={busy || !canConnect} onClick={async () => {
        setBusy(true); await action(() => window.autochat.save({ ...input, onboarded: true })); setBusy(false)
      }}>Abrir sin probar</button>}
    </form>
    <p className="local-note">Una conversación simulada. Tú decides cuándo pausarla.</p>
  </main>
}
