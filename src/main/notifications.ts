import { Notification } from 'electron'
import type { Message, Preferences } from '../shared/types'

export class Notices {
  private active = new Set<Notification>()

  constructor(private readonly icon: string, private readonly open: () => void, private readonly failure: () => void) {}

  show(message: Message, settings: Preferences): void {
    if (!settings.notifications || !Notification.isSupported()) return
    try {
      const notification = new Notification({ title: settings.name, body: message.text, icon: this.icon, silent: !settings.sound })
      this.active.add(notification)
      notification.on('click', this.open)
      notification.on('failed', () => { this.active.delete(notification); this.failure() })
      notification.on('close', () => this.active.delete(notification))
      notification.show()
    } catch { this.failure() }
  }

  clear(): void {
    this.active.forEach(notification => notification.close())
    this.active.clear()
  }
}
