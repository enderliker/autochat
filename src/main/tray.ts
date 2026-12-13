import { Menu, nativeImage, Tray } from 'electron'
import { desktopText } from '../shared/i18n'
import type { Language } from '../shared/types'

export function makeTray(icon: string, unreadIcon: string, actions: { open(): void; mute(): void; pause(): void; quit(): void }) {
  const normal = nativeImage.createFromPath(icon).resize({ width: 32, height: 32 })
  const unread = nativeImage.createFromPath(unreadIcon).resize({ width: 32, height: 32 })
  const tray = new Tray(normal)
  tray.on('click', actions.open)
  tray.on('double-click', actions.open)
  let last = ''
  return {
    update(count: number, paused: boolean, muted: boolean, language: Language) {
      const key = `${count}:${paused}:${muted}:${language}`
      if (key === last) return
      last = key
      tray.setImage(count > 0 ? unread : normal)
      const text = desktopText[language]
      tray.setToolTip(count > 0 ? `AutoChat · ${count} ${text.unread}` : 'AutoChat')
      tray.setContextMenu(Menu.buildFromTemplate([
        { label: text.open, click: actions.open },
        { label: muted ? text.unmute : text.mute, click: actions.mute },
        { label: paused ? text.resume : text.pause, click: actions.pause },
        { type: 'separator' }, { label: text.quit, click: actions.quit },
      ]))
    },
  }
}
