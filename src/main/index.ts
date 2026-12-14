import { app, BrowserWindow, dialog, Menu, powerMonitor, screen, session } from 'electron'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { DAY, IPC, type Snapshot } from '../shared/types'
import { desktopText } from '../shared/i18n'
import { autostart } from './autostart'
import { Conversation } from './conversation'
import { registerIpc } from './ipc'
import { Notices } from './notifications'
import { createProvider, type Provider } from './providers'
import { listModels } from './providers/models'
import { phase } from './relationship'
import { activeCredential, publicSettings, readSecret, resolveConnection, settingsPatch } from './security'
import { atomicWrite, Store } from './store'
import { systemClock } from './time'
import { makeTray } from './tray'

app.setName('AutoChat')
if (process.platform === 'linux') app.setDesktopName('autochat.desktop')
if (process.platform === 'win32') app.setAppUserModelId('ai.autochat.desktop')
app.commandLine.appendSwitch('disable-breakpad')

if (!app.requestSingleInstanceLock()) app.quit()
else void app.whenReady().then(start).catch(() => {
  const text = desktopText[app.getLocale().startsWith('es') ? 'es' : 'en']
  dialog.showErrorBox(text.startupTitle, text.startupMessage)
  app.quit()
})

function start(): void {
  const development = !app.isPackaged
  const store = new Store(app.getPath('userData'), development)
  const rawScale = development ? Number(process.env.AUTOCHAT_TIME_SCALE) : 1
  const clock = systemClock(store.state.timestamp, Number.isFinite(rawScale) ? Math.max(1, Math.min(3600, rawScale)) : 1)
  const iconDir = app.isPackaged ? join(process.resourcesPath, 'icons') : join(app.getAppPath(), 'resources')
  const icon = join(iconDir, 'icon.png')
  const preload = join(import.meta.dirname, '../preload/index.cjs')
  const renderer = join(import.meta.dirname, '../renderer/index.html')
  const devUrl = app.isPackaged ? undefined : process.env.ELECTRON_RENDERER_URL
  const entry = devUrl ? new URL(devUrl).href : pathToFileURL(renderer).href
  const localFiles = pathToFileURL(join(import.meta.dirname, '../renderer/')).href
  let win: BrowserWindow | null = null
  let chatVisible = false
  let quitting = false
  let testing = false
  let modelLookup: AbortController | undefined
  let client: Provider | undefined
  let tray: ReturnType<typeof makeTray> | undefined
  const log = store.log.bind(store)
  const notices = new Notices(icon, () => { open(true) }, () => log('notification', 'unavailable'))

  const engine = new Conversation(store, clock, {
    connected: () => Boolean(client),
    change: broadcast,
    delivered(message, first) {
      if (win && !win.isDestroyed()) win.webContents.send(IPC.message, message)
      if (first && (!win?.isFocused() || !win.isVisible() || win.isMinimized()) && (store.state.muteUntil ?? 0) <= clock.now()) notices.show(message, store.settings)
    },
    async draft(prompt, signal) {
      if (!client) throw new Error('No active provider')
      return client.draft(prompt, signal)
    },
    error: () => log('runtime', 'worker_error'),
  })

  function knownSecrets() { return Object.values(store.settings.credentials).flatMap(value => readSecret(value) ?? []) }

  function reconnect() {
    const ollama = store.settings.provider === 'ollama'
    const key = ollama ? '' : readSecret(activeCredential(store.settings))
    client = undefined
    if ((ollama || key) && store.settings.model) {
      try { client = createProvider(store.settings, key ?? '', log, development, knownSecrets()) }
      catch { log('runtime', 'provider_config') }
    }
  }
  reconnect()

  function snapshot(): Snapshot {
    const state = store.state
    return { settings: publicSettings(store.settings, development), messages: store.messages,
      typing: engine.typing, offline: engine.offline, interrupted: engine.interrupted, connected: Boolean(client), paused: state.paused, muteUntil: state.muteUntil,
      nextImpulseAt: state.paused || state.contactOnHold || state.relationship.block.active ? null : state.nextImpulseAt,
      retryMessageId: state.pending?.failed ? state.pendingIds.at(-1) ?? null : null,
      relationship: { phase: phase(state.relationship), events: state.relationship.events, memory: state.memory,
        block: state.relationship.block, grievances: state.relationship.grievances,
        blockedTopics: state.blockedTopics,
        threads: state.threads.filter(thread => thread.status === 'open')
          .map(({ id, summary, createdAt, dueAt, status, sourceMessageId }) => ({ id, summary, createdAt, dueAt, status, sourceMessageId })) },
    }
  }

  function broadcast() {
    tray?.update(store.messages.filter(message => message.role === 'assistant' && !message.readAt).length,
      store.state.paused, (store.state.muteUntil ?? 0) > clock.now(), store.settings.language)
    if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send(IPC.update, snapshot())
  }

  function presence() {
    engine.setVisible(Boolean(win?.isVisible() && !win.isMinimized() && win.isFocused() && chatVisible))
  }

  function create(hidden: boolean) {
    chatVisible = false
    const { width, height } = screen.getPrimaryDisplay().workAreaSize
    const window = new BrowserWindow({ width: Math.min(1160, width), height: Math.min(780, height), minWidth: Math.min(700, width), minHeight: Math.min(540, height), show: false, paintWhenInitiallyHidden: !hidden,
      title: 'AutoChat', backgroundColor: '#f4eee2', icon, autoHideMenuBar: true,
      webPreferences: { preload, contextIsolation: true, nodeIntegration: false, sandbox: true },
    })
    win = window
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    window.webContents.on('will-navigate', event => event.preventDefault())
    window.once('ready-to-show', () => { if (!hidden || !store.settings.onboarded) window.show() })
    window.on('close', event => {
      if (!quitting && tray && store.settings.closeToTray) { event.preventDefault(); window.hide() }
    })
    window.on('closed', () => { win = null; chatVisible = false; presence() })
    window.on('focus', presence).on('blur', presence).on('hide', presence).on('show', presence).on('minimize', presence).on('restore', presence)
    void (devUrl ? window.loadURL(devUrl) : window.loadFile(renderer)).catch(() => log('runtime', 'renderer_load'))
    return window
  }

  function open(fromNotice = false) {
    const window = win ?? create(false)
    if (window.isMinimized()) window.restore()
    window.show()
    window.focus()
    if (fromNotice) { chatVisible = true; window.webContents.send('app:open-chat') }
    presence()
  }

  function quit() { quitting = true; app.quit() }

  Menu.setApplicationMenu(null)
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
  session.defaultSession.setPermissionCheckHandler(() => false)
  session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
    if (details.url.startsWith(localFiles) || details.url.startsWith('data:')) { callback({}); return }
    if (devUrl) {
      const url = new URL(details.url)
      const local = new URL(devUrl)
      if (url.origin === local.origin || (url.protocol === 'ws:' && url.host === local.host)) { callback({}); return }
    }
    callback({ cancel: true })
  })
  try {
    tray = makeTray(icon, join(iconDir, 'unread.png'), { open, mute: () => engine.mute(store.state.muteUntil ? 'off' : 'one'),
      pause: () => engine.pause(!store.state.paused), quit })
  } catch { log('runtime', 'tray_unavailable') }

  registerIpc(event => event.sender === win?.webContents && event.senderFrame === event.sender.mainFrame && event.senderFrame?.url === entry, {
    async get() { return snapshot() },
    async send(text) { engine.send(text) },
    async seen(visible) { chatVisible = visible; presence() },
    async retry() { engine.retry() },
    async save(input) {
      const previous = store.settings
      const { settings: updated } = settingsPatch(previous, input, development)
      if (updated.autostart !== previous.autostart) autostart(updated.autostart, app.isPackaged, app.getAppPath(), icon)
      store.saveSettings(updated)
      const connectionChanged = updated.credentials !== previous.credentials || updated.provider !== previous.provider ||
        updated.baseUrl !== previous.baseUrl || updated.model !== previous.model
      if (connectionChanged || !client) reconnect()
      if (connectionChanged || updated.onboarded !== previous.onboarded || updated.language !== previous.language ||
          updated.emotion !== previous.emotion || updated.pace !== previous.pace || updated.proactive !== previous.proactive) engine.settingsChanged()
      else broadcast()
    },
    async test(input) {
      if (testing) return { ok: false, code: 'testingBusy' }
      try {
        testing = true
        const { settings, key } = settingsPatch(store.settings, input, development, true)
        if (!key && settings.provider !== 'ollama') return { ok: false, code: 'keyRequired' }
        return await createProvider(settings, key ?? '', log, development, knownSecrets()).test()
      } catch (error) { return { ok: false, code: error instanceof Error && error.message === 'autochat:invalidEndpoint' ? 'invalidEndpoint' : 'invalidConnection' } }
      finally { testing = false }
    },
    async models(input) {
      modelLookup?.abort()
      const lookup = new AbortController()
      modelLookup = lookup
      try {
        const { provider, baseUrl, key } = resolveConnection(store.settings, input, development)
        if (!key && provider !== 'ollama') return { ok: false, code: 'keyRequired' }
        const result = await listModels({ provider, baseUrl }, key ?? '', development, lookup.signal)
        if (!lookup.signal.aborted) log('models', result.ok ? 'ok' : result.code)
        return result
      } catch (error) { return { ok: false, code: error instanceof Error && error.message === 'autochat:invalidEndpoint' ? 'invalidEndpoint' : 'invalidConnection' } }
      finally { if (modelLookup === lookup) modelLookup = undefined }
    },
    async pause(paused) { engine.pause(paused) },
    async mute(mode) { engine.mute(mode) },
    async reset() { engine.reset() },
    async forget(id) { engine.forget(id) },
    async editMemory(id, text) { engine.editMemory(id, text) },
    async blockTopic(id, text) { engine.blockTopic(id, text) },
    async unblockTopic(id) { engine.unblockTopic(id) },
    async closeThread(id) { engine.closeThread(id) },
    async wipe() {
      modelLookup?.abort()
      if (store.settings.autostart) autostart(false, app.isPackaged, app.getAppPath(), icon)
      engine.stop()
      notices.clear()
      store.clear()
      reconnect()
      engine.settingsChanged()
      engine.start()
    },
    async exportChat() {
      if (!win) return false
      const choice = await dialog.showSaveDialog(win, { title: desktopText[store.settings.language].exportTitle, defaultPath: 'autochat.json', filters: [{ name: 'JSON', extensions: ['json'] }] })
      if (choice.canceled || !choice.filePath) return false
      atomicWrite(choice.filePath, JSON.stringify({ schemaVersion: 2, persona: store.settings.name, messages: store.messages }, null, 2))
      return true
    },
    async quit() { quit() },
  })

  app.on('second-instance', () => open())
  app.on('activate', () => open())
  app.on('window-all-closed', () => { if (!tray || !store.settings.closeToTray) quit() })
  app.on('before-quit', () => { quitting = true; modelLookup?.abort(); engine.stop(); notices.clear() })
  powerMonitor.on('resume', () => engine.wake())

  if (store.state.pending && store.state.timestamp < clock.now() - DAY && !store.state.pending.failed) log('runtime', 'resume_after_absence')
  engine.start()
  create(Boolean(tray && store.settings.onboarded && (process.argv.includes('--hidden') || store.settings.startMinimized)))
  if (store.recoveredData) {
    const text = desktopText[store.settings.language]
    void dialog.showMessageBox({ type: 'warning', title: text.recoveredTitle, message: text.recoveredMessage, detail: text.recoveredDetail, buttons: ['OK'] })
  }
}
