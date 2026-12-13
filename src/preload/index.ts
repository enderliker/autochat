import { contextBridge, ipcRenderer } from 'electron'
import { IPC, type AutoChatBridge, type Message, type Snapshot } from '../shared/types'

const bridge: AutoChatBridge = {
  get: () => ipcRenderer.invoke(IPC.history), send: text => ipcRenderer.invoke(IPC.send, text), seen: visible => ipcRenderer.invoke(IPC.seen, visible),
  retry: () => ipcRenderer.invoke(IPC.retry), save: input => ipcRenderer.invoke(IPC.settings, input), test: input => ipcRenderer.invoke(IPC.test, input),
  models: input => ipcRenderer.invoke(IPC.models, input),
  pause: paused => ipcRenderer.invoke(IPC.pause, paused), mute: mode => ipcRenderer.invoke(IPC.mute, mode), reset: () => ipcRenderer.invoke(IPC.reset),
  forget: id => ipcRenderer.invoke(IPC.forget, id), wipe: () => ipcRenderer.invoke(IPC.wipe), exportChat: () => ipcRenderer.invoke(IPC.export), quit: () => ipcRenderer.invoke(IPC.quit),
  editMemory: (id, text) => ipcRenderer.invoke(IPC.editMemory, id, text), blockTopic: (id, text) => ipcRenderer.invoke(IPC.blockTopic, id, text),
  unblockTopic: id => ipcRenderer.invoke(IPC.unblockTopic, id), closeThread: id => ipcRenderer.invoke(IPC.closeThread, id),
  subscribe: listener => {
    const event = (_event: Electron.IpcRendererEvent, snapshot: Snapshot) => listener(snapshot)
    ipcRenderer.on(IPC.update, event)
    return () => { ipcRenderer.removeListener(IPC.update, event) }
  },
  onMessage: listener => {
    const event = (_event: Electron.IpcRendererEvent, message: Message) => listener(message)
    ipcRenderer.on(IPC.message, event)
    return () => { ipcRenderer.removeListener(IPC.message, event) }
  },
  onOpenChat: listener => {
    const event = () => listener()
    ipcRenderer.on('app:open-chat', event)
    return () => { ipcRenderer.removeListener('app:open-chat', event) }
  },
}

contextBridge.exposeInMainWorld('autochat', bridge)
