import { Menu, nativeImage, Tray } from 'electron'

export function makeTray(icon: string, unreadIcon: string, actions: { open(): void; mute(): void; pause(): void; quit(): void }) {
  const normal = nativeImage.createFromPath(icon).resize({ width: 32, height: 32 })
  const unread = nativeImage.createFromPath(unreadIcon).resize({ width: 32, height: 32 })
  const tray = new Tray(normal)
  tray.on('click', actions.open)
  tray.on('double-click', actions.open)
  let last = ''
  return {
    update(count: number, paused: boolean, muted: boolean) {
      const key = `${count}:${paused}:${muted}`
      if (key === last) return
      last = key
      tray.setImage(count > 0 ? unread : normal)
      tray.setToolTip(count > 0 ? `AutoChat · ${count} sin leer` : 'AutoChat')
      tray.setContextMenu(Menu.buildFromTemplate([
        { label: 'Abrir AutoChat', click: actions.open },
        { label: muted ? 'Activar avisos' : 'Silenciar 1 h', click: actions.mute },
        { label: paused ? 'Reanudar' : 'Pausar', click: actions.pause },
        { type: 'separator' }, { label: 'Salir', click: actions.quit },
      ]))
    },
  }
}
