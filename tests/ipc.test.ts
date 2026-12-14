import { beforeEach, describe, expect, it, vi } from 'vitest'

const ipc = vi.hoisted(() => ({ handlers: new Map<string, (...args: any[]) => unknown>() }))
vi.mock('electron', () => ({ ipcMain: { handle: (channel: string, handler: (...args: any[]) => unknown) => ipc.handlers.set(channel, handler) } }))

import { registerIpc } from '../src/main/ipc'
import { IPC } from '../src/shared/types'

describe('IPC main boundary', () => {
  const api = {
    get: vi.fn(), send: vi.fn(), seen: vi.fn(), retry: vi.fn(), save: vi.fn(), test: vi.fn(), models: vi.fn(),
    pause: vi.fn(), mute: vi.fn(), reset: vi.fn(), forget: vi.fn(), editMemory: vi.fn(), blockTopic: vi.fn(),
    unblockTopic: vi.fn(), closeThread: vi.fn(), wipe: vi.fn(), exportChat: vi.fn(), quit: vi.fn(),
  }
  const trustedEvent = { sender: 'trusted', senderFrame: 'main' }
  const invoke = (channel: string, ...args: unknown[]) => ipc.handlers.get(channel)?.(trustedEvent, ...args)

  beforeEach(() => {
    ipc.handlers.clear()
    Object.values(api).forEach(mock => mock.mockReset())
    registerIpc(event => String(event.sender) === 'trusted' && String(event.senderFrame) === 'main', api)
  })

  it('rejects requests from an untrusted sender before dispatching any action', async () => {
    const handler = ipc.handlers.get(IPC.send)!
    await expect(Promise.resolve().then(() => handler({ sender: 'untrusted', senderFrame: 'main' }, 'hello'))).rejects.toThrow('Unauthorized request')
    expect(api.send).not.toHaveBeenCalled()
  })

  it('checks dangerous or malformed arguments before forwarding them', () => {
    invoke(IPC.send, 42)
    invoke(IPC.mute, 'forever')
    invoke(IPC.editMemory, 'memory', 'x'.repeat(261))
    invoke(IPC.blockTopic, null, 'topic')
    expect(api.send).not.toHaveBeenCalled()
    expect(api.mute).not.toHaveBeenCalled()
    expect(api.editMemory).not.toHaveBeenCalled()
    expect(api.blockTopic).not.toHaveBeenCalled()
  })

  it('forwards valid calls and normalizes boolean inputs', () => {
    invoke(IPC.send, 'hello')
    invoke(IPC.seen, 1)
    invoke(IPC.pause, true)
    invoke(IPC.mute, 'tomorrow')
    expect(api.send).toHaveBeenCalledWith('hello')
    expect(api.seen).toHaveBeenCalledWith(false)
    expect(api.pause).toHaveBeenCalledWith(true)
    expect(api.mute).toHaveBeenCalledWith('tomorrow')
  })
})
