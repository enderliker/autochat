import { useState, type FormEvent, type ReactNode } from 'react'
import { BellOff, Download, LogOut, Pause, Play, Trash2 } from 'lucide-react'
import type { EmotionalMode, Gender, Preferences, SettingsInput, Snapshot } from '../../shared/types'
import { ConnectionFields, useConnection } from './ConnectionFields'
import { action, useChat } from './store'
import { Confirm, formatTime } from './ui'

type SwitchKey = 'notifications' | 'sound' | 'autostart' | 'startMinimized' | 'closeToTray'

function Switch({ children, checked, change, disabled = false }: { children: ReactNode; checked: boolean; change(value: boolean): void; disabled?: boolean }) {
  return <label className="switch"><span>{children}</span><input type="checkbox" checked={checked} disabled={disabled} onChange={event => change(event.target.checked)} /></label>
}

export function SettingsView({ snapshot }: { snapshot: Snapshot }) {
  const { settings, paused, muteUntil } = snapshot
  const [draft, setDraft] = useState<Partial<Preferences>>({})
  const connection = useConnection(settings)
  const [busy, setBusy] = useState<'save' | 'test' | null>(null)
  const [wipe, setWipe] = useState(false)
  const values = { ...settings, ...draft }
  const input: SettingsInput = { ...draft, ...connection.input }
  const changed = Object.keys(draft).length > 0 || connection.changed
  const update = <Key extends keyof Preferences>(key: Key, value: Preferences[Key]) => setDraft(previous => ({ ...previous, [key]: value }))

  async function save(event: FormEvent) {
    event.preventDefault()
    if (busy || !changed) return
    setBusy('save')
    if (await action(() => window.autochat.save(input), 'Ajustes guardados.')) { setDraft({}); connection.clear() }
    setBusy(null)
  }

  function switches(key: SwitchKey, label: string, disabled = false) {
    return <Switch checked={values[key]} change={value => update(key, value)} disabled={disabled}>{label}</Switch>
  }

  return <main className="panel settings scroll-pane">
    <h1>Ajustes</h1>
    <section className="setting-section">
      <h2>Disponibilidad</h2><p>Pausar detiene los mensajes. Silenciar apaga los avisos y aplaza las preguntas sobre hilos.</p>
      <button className="secondary" onClick={() => void action(() => window.autochat.pause(!paused))}>
        {paused ? <Play size={16} /> : <Pause size={16} />}{paused ? 'Reanudar conversación' : 'Pausar conversación'}</button>
      <div className="availability"><BellOff size={16} /><span>{muteUntil ? `Sin avisos hasta las ${formatTime(muteUntil)}` : 'Silenciar avisos'}</span></div>
      <div className="button-row">{([{ mode: 'one', label: '1 h' }, { mode: 'three', label: '3 h' }, { mode: 'tomorrow', label: 'Hasta mañana' },
        ...(muteUntil ? [{ mode: 'off', label: 'Activar avisos' }] : [])] as const).map(item => <button type="button" className="secondary compact" key={item.mode}
        onClick={() => void action(() => window.autochat.mute(item.mode as 'one' | 'three' | 'tomorrow' | 'off'))}>{item.label}</button>)}</div>
    </section>
    <form onSubmit={event => void save(event)}>
      <fieldset className="settings-fields" disabled={Boolean(busy)}>
        <section><h2>Persona</h2><div className="field-pair"><label className="field">Nombre<input value={values.name} maxLength={32} required onChange={event => update('name', event.target.value)} /></label>
          <label className="field">Pronombre<select value={values.gender} onChange={event => update('gender', event.target.value as Gender)}><option>ella</option><option>él</option><option>elle</option></select></label></div>
          <label className="field">Rasgos<textarea rows={2} value={values.character} maxLength={160} required onChange={event => update('character', event.target.value)} /></label>
          <label className="field pace">Ritmo base <output>{values.pace} inicios al día</output><input aria-label="Ritmo base" type="range" min="3" max="8" value={values.pace} onChange={event => update('pace', Number(event.target.value))} />
            <span className="help">Es una referencia, no un horario. Cambia según el intercambio.</span></label>
          <label className="field">Modo emocional<select value={values.emotion} onChange={event => update('emotion', event.target.value as EmotionalMode)}><option value="realistic">Realista</option><option value="soft">Suave</option><option value="off">Sin enfado</option></select></label>
        </section>
        <section><h2>Conexión con el proveedor</h2>
          <ConnectionFields connection={connection} />
          <button className="secondary" type="button" disabled={Boolean(busy) || !connection.ready} onClick={async () => {
            setBusy('test')
            const result = await window.autochat.test(input).catch(() => ({ ok: false, message: 'No se pudo probar la conexión.' }))
            connection.setStatus(result); setBusy(null)
          }}>{busy === 'test' ? 'Probando…' : 'Probar conexión'}</button>
        </section>
        <section><h2>Escritorio</h2>
          {switches('notifications', 'Notificaciones')}{switches('sound', 'Sonido de notificaciones', !values.notifications)}
          {switches('autostart', 'Abrir al iniciar sesión')}{switches('startMinimized', 'Abrir sin mostrar la ventana')}{switches('closeToTray', 'Seguir en la bandeja al cerrar')}
        </section>
      </fieldset>
      <button className="primary" type="submit" disabled={Boolean(busy) || !changed}>{busy === 'save' ? 'Guardando…' : 'Guardar cambios'}</button>
    </form>
    <section><h2>Datos y privacidad</h2><p>AutoChat simula una persona y no observa lo que haces fuera del chat. Envía mensajes recientes, recuerdos seleccionados y contexto de la relación a la URL del proveedor activo para redactar mensajes.</p>
      <div className="data-actions">
        <button className="secondary" onClick={() => void action(async () => { if (await window.autochat.exportChat()) useChat.getState().setAlert('Chat exportado.') })}><Download size={16} /> Exportar chat</button>
        <button className="secondary danger" onClick={() => setWipe(true)}><Trash2 size={16} /> Borrar datos locales</button>
        <button className="text-button" onClick={() => void action(window.autochat.quit)}><LogOut size={16} /> Salir de AutoChat</button>
      </div>
    </section>
    {wipe && <Confirm title="¿Borrar los datos locales?" label="Borrar datos" cancel={() => setWipe(false)} confirm={() => {
      setWipe(false); void action(window.autochat.wipe)
    }}>El historial, los recuerdos, los ajustes y las claves guardadas se borrarán de este equipo. Las exportaciones no se borran.</Confirm>}
  </main>
}
