import { useState, type FormEvent, type ReactNode } from 'react'
import { BellOff, Download, LogOut, Pause, Play, Trash2 } from 'lucide-react'
import type { EmotionalMode, Gender, Preferences, ReplyStyle, Snapshot } from '../../shared/types'
import { ConnectionFields, useConnection } from './ConnectionFields'
import { interpolate, strings, useText } from './i18n'
import { action, useChat } from './store'
import { Confirm, formatTime, LanguageSelect } from './ui'

type SwitchKey = 'notifications' | 'sound' | 'autostart' | 'startMinimized' | 'closeToTray' | 'proactive' | 'simulateTyping'

function Switch({ children, checked, change, disabled = false }: { children: ReactNode; checked: boolean; change(value: boolean): void; disabled?: boolean }) {
  return <label className="switch"><span>{children}</span><input type="checkbox" checked={checked} disabled={disabled} onChange={event => change(event.target.checked)} /></label>
}

export function SettingsView({ snapshot }: { snapshot: Snapshot }) {
  const { settings, paused, muteUntil } = snapshot
  const [draft, setDraft] = useState<Partial<Preferences>>({})
  const connection = useConnection(settings)
  const [busy, setBusy] = useState<'save' | 'test' | null>(null)
  const [wipe, setWipe] = useState(false)
  const text = useText()
  const values = { ...settings, ...draft }
  const preset = (['curious', 'direct', 'warmStyle'] as const).find(key => Object.values(strings).some(stringsForLanguage => stringsForLanguage[key] === values.character))
  const changed = Object.keys(draft).length > 0 || connection.changed
  const update = <Key extends keyof Preferences>(key: Key, value: Preferences[Key]) => setDraft(previous => ({ ...previous, [key]: value }))

  async function save(event: FormEvent) {
    event.preventDefault()
    if (busy || !changed || (connection.changed && !connection.ready)) return
    setBusy('save')
    const input = { ...draft, ...(connection.changed ? connection.input : {}) }
    if (await action(() => window.autochat.save(input), text.saved)) { setDraft({}); connection.clear() }
    setBusy(null)
  }

  function switches(key: SwitchKey, disabled = false) {
    return <Switch checked={values[key]} change={value => update(key, value)} disabled={disabled}>{text[key]}</Switch>
  }

  return <main className="panel settings scroll-pane">
    <div className="panel-heading"><h1>{text.settings}</h1>
      <LanguageSelect language={settings.language} disabled={Boolean(busy)} onChange={language => void action(() => window.autochat.save({ language }))} /></div>
    <form onSubmit={event => void save(event)}>
      <fieldset className="settings-fields" disabled={Boolean(busy)}>
        <section><h2>{text.persona}</h2><div className="field-pair"><label className="field">{text.name}<input value={values.name} maxLength={32} required onChange={event => update('name', event.target.value)} /></label>
          <label className="field">{text.pronouns}<select value={values.gender} onChange={event => update('gender', event.target.value as Gender)}>
            <option value="ella">{text.she}</option><option value="él">{text.he}</option><option value="elle">{text.they}</option></select></label></div>
          <label className="field">{text.traits}<textarea rows={2} value={preset ? text[preset] : values.character} maxLength={160} required onChange={event => update('character', event.target.value)} /></label>
          <label className="field pace">{text.pace} <output>{values.pace} {text.paceUnit}</output><input aria-label={text.pace} type="range" min="3" max="8" value={values.pace} onChange={event => update('pace', Number(event.target.value))} />
            <span className="help">{text.paceHelp}</span></label>
          <label className="field">{text.replyStyle}<select value={values.replyStyle} onChange={event => update('replyStyle', event.target.value as ReplyStyle)}>
            <option value="concise">{text.conciseStyle}</option><option value="natural">{text.naturalStyle}</option><option value="expressive">{text.expressiveStyle}</option></select></label>
          <label className="field">{text.emotion}<select value={values.emotion} onChange={event => update('emotion', event.target.value as EmotionalMode)}>
            <option value="realistic">{text.realistic}</option><option value="soft">{text.soft}</option><option value="off">{text.off}</option></select></label>
        </section>
        <section><h2>{text.connection}</h2><ConnectionFields connection={connection} />
          <button className="secondary" type="button" disabled={Boolean(busy) || !connection.ready} onClick={async () => {
            setBusy('test')
            const result = await window.autochat.test(connection.input).catch(() => ({ ok: false, code: 'connectionFailed' } as const))
            connection.setStatus(result); setBusy(null)
          }}>{busy === 'test' ? text.testing : text.testConnection}</button>
        </section>
        <section><h2>{text.desktop}</h2>
          {switches('notifications')}{switches('sound', !values.notifications)}
          {switches('autostart')}{switches('startMinimized')}{switches('closeToTray')}
        </section>
        <section><h2>{text.availability}</h2><p>{text.availabilityCopy}</p>
          {switches('proactive')}
          <p className="help">{text.proactiveHelp}</p>
          {switches('simulateTyping')}
          <p className="help">{text.simulateTypingHelp}</p>
          <button type="button" className="secondary" onClick={() => void action(() => window.autochat.pause(!paused))}>
            {paused ? <Play size={16} /> : <Pause size={16} />}{paused ? text.resume : text.pause}</button>
          <div className="availability"><BellOff size={16} /><span>{muteUntil ? interpolate(text.mutedUntil, { time: formatTime(muteUntil, settings.language) }) : text.mute}</span></div>
          <div className="button-row">{([{ mode: 'one', label: '1 h' }, { mode: 'three', label: '3 h' }, { mode: 'tomorrow', label: text.tomorrow },
            ...(muteUntil ? [{ mode: 'off' as const, label: text.unmute }] : [])] as const).map(item => <button type="button" className="secondary compact" key={item.mode}
            onClick={() => void action(() => window.autochat.mute(item.mode))}>{item.label}</button>)}</div>
        </section>
      </fieldset>
      <div className="settings-actions"><button className="primary" type="submit" disabled={Boolean(busy) || !changed || (connection.changed && !connection.ready)}>{busy === 'save' ? text.saving : text.save}</button></div>
    </form>
    <section><h2>{text.privacy}</h2><p>{text.privacyCopy}</p>
      <div className="data-actions">
        <button className="secondary" onClick={() => void action(async () => { if (await window.autochat.exportChat()) useChat.getState().setAlert(text.exported) })}><Download size={16} /> {text.export}</button>
        <button className="secondary danger" onClick={() => setWipe(true)}><Trash2 size={16} /> {text.wipe}</button>
        <button className="text-button" onClick={() => void action(window.autochat.quit)}><LogOut size={16} /> {text.quit}</button>
      </div>
    </section>
    {wipe && <Confirm title={text.wipeTitle} label={text.wipe} cancel={() => setWipe(false)} confirm={() => {
      setWipe(false); void action(window.autochat.wipe)
    }}>{text.wipeCopy}</Confirm>}
  </main>
}
