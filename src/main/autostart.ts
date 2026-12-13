import { app } from 'electron'
import { chmodSync, mkdirSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { atomicWrite } from './store'

function execArg(arg: string): string {
  if (/[\n\r\0]/u.test(arg)) throw new Error('Invalid path')
  return `"${arg.replace(/[%\\"`$]/gu, char => char === '%' ? '%%' : char === '\\' ? '\\\\' : `\\${char}`)}"`
}

export function autostart(enabled: boolean, packaged: boolean, appPath: string, icon: string): void {
  if (process.platform === 'win32') {
    app.setLoginItemSettings({ openAtLogin: enabled, path: process.execPath, args: [...(!packaged ? [appPath] : []), '--hidden'] })
    return
  }
  if (process.platform !== 'linux') return
  const directory = join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'autostart')
  const target = join(directory, 'autochat.desktop')
  if (!enabled) { rmSync(target, { force: true }); return }
  const appImage = process.env.APPIMAGE
  const isAppImage = packaged && appImage && isAbsolute(appImage)
  const extracted = isAppImage && (process.env.APPIMAGE_EXTRACT_AND_RUN || process.env.APPDIR?.includes('/appimage_extracted_'))
  const command = [isAppImage ? appImage : process.execPath, ...(extracted ? ['--appimage-extract-and-run'] : []), ...(!packaged ? [appPath] : []), '--hidden']
  mkdirSync(directory, { recursive: true })
  atomicWrite(target, `[Desktop Entry]\nType=Application\nName=AutoChat\nComment=Desktop chat with an AI persona\nComment[es]=Chat de escritorio con una IA\nExec=${command.map(execArg).join(' ')}\nIcon=${icon.replace(/[\n\r]/gu, '')}\nTerminal=false\nStartupNotify=false\nCategories=Network;\n`)
  chmodSync(target, 0o644)
}
