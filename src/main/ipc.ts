import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import { IPC, type AutoChatBridge, type ModelListInput, type SettingsInput } from '../shared/types'

export function registerIpc(trusted: (event: IpcMainInvokeEvent) => boolean, api: Omit<AutoChatBridge, 'subscribe' | 'onMessage' | 'onOpenChat'>): void {
  const handle = <Args extends unknown[]>(channel: string, callback: (...args: Args) => unknown) => {
    ipcMain.handle(channel, (event, ...args: Args) => {
      if (!trusted(event)) throw new Error('Unauthorized request')
      return callback(...args)
    })
  }
  handle(IPC.history, api.get)
  handle(IPC.send, (text: string) => typeof text === 'string' ? api.send(text) : undefined)
  handle(IPC.seen, (visible: boolean) => api.seen(visible === true))
  handle(IPC.retry, api.retry)
  handle(IPC.settings, (input: SettingsInput) => api.save(input))
  handle(IPC.test, (input: SettingsInput) => api.test(input))
  handle(IPC.models, (input: ModelListInput) => api.models(input))
  handle(IPC.pause, (paused: boolean) => api.pause(paused === true))
  handle(IPC.mute, (mode: 'one' | 'three' | 'tomorrow' | 'off') => ['one', 'three', 'tomorrow', 'off'].includes(mode) ? api.mute(mode) : undefined)
  handle(IPC.reset, api.reset)
  handle(IPC.forget, (id: string) => typeof id === 'string' ? api.forget(id) : undefined)
  handle(IPC.editMemory, (id: string, text: string) => typeof id === 'string' && typeof text === 'string' && text.length <= 260 ? api.editMemory(id, text) : undefined)
  handle(IPC.blockTopic, (id: string, text: string) => typeof id === 'string' && typeof text === 'string' && text.length <= 260 ? api.blockTopic(id, text) : undefined)
  handle(IPC.unblockTopic, (id: string) => typeof id === 'string' ? api.unblockTopic(id) : undefined)
  handle(IPC.closeThread, (id: string) => typeof id === 'string' ? api.closeThread(id) : undefined)
  handle(IPC.wipe, api.wipe)
  handle(IPC.export, api.exportChat)
  handle(IPC.quit, api.quit)
}
