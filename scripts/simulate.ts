import { DAY, HOUR, type Message } from '../src/shared/types'
import { applyUser, newRelationship, phase, repair } from '../src/main/relationship'
import { afterWake, initiativeNotBefore, nextEnergy, nextImpulse, randomFrom } from '../src/main/scheduler'
import { evaluateSeen, nudgeDelivered, trackSeen } from '../src/main/seen'

const daysIndex = process.argv.indexOf('--days')
const days = daysIndex < 0 ? 30 : Number(process.argv[daysIndex + 1])
if (!Number.isInteger(days) || days < 1 || days > 365) throw new Error('Usa --days con un entero entre 1 y 365.')

const random = randomFrom({ seed: 137 })
const start = new Date(2026, 0, 1).valueOf()
let now = start
let energy = 0.5
let engagement = 0.5
const counts = new Map<string, string[]>()
const date = new Intl.DateTimeFormat('es', { month: 'short', day: '2-digit' })
const time = new Intl.DateTimeFormat('es', { hour: '2-digit', minute: '2-digit' })
while (now < start + days * DAY) {
  energy = nextEnergy(energy, random)
  engagement = engagement * 0.8 + (random() < 0.7 ? 0.85 : 0.33) * 0.2
  now = nextImpulse(now, 5, energy, engagement, 0, random)
  if (now >= start + days * DAY) break
  const key = date.format(now)
  counts.set(key, [...(counts.get(key) ?? []), time.format(now)])
}

let total = 0
for (let day = 0; day < days; day++) {
  const key = date.format(start + day * DAY)
  const times = counts.get(key) ?? []
  total += times.length
  console.log(`${key} (${times.length}): ${times.join(', ') || 'silencio'}`)
}
console.log(`\nMedia: ${(total / days).toFixed(2)} inicios/día con interacción habitual.`)

const relation = newRelationship()
const last: Message = { id: 'seen', exchangeId: 'initiative:seen', kind: 'initiative', role: 'assistant', text: 'hola', ts: now, readAt: now }
trackSeen(relation, [last], now, random)
const seen = relation.seenUnanswered[0]
if (evaluateSeen(relation, seen, 'realistic', seen.dueAt!, () => 0.2)) nudgeDelivered(seen, now + 12 * HOUR, random)
console.log(`Visto: ${relation.events.length} evento, ${seen.nudges} seguimiento, fase ${phase(relation)}.`)
for (let index = 0; index < 6; index++) applyUser(relation, 'idiota', 'realistic', now + index)
console.log(`Hostilidad repetida: ${phase(relation)}.`)
repair(relation, now + HOUR)
console.log(`Disculpa: ${phase(relation)}; ${relation.grievances.filter(item => !item.resolved).length} agravios abiertos.`)
const wake = now + 3 * DAY
console.log(`Ausencia de tres días: ${afterWake(now + HOUR, wake, random) === null ? 'se descarta el impulso vencido' : 'impulso vigente'}.`)
console.log(`Tras tres iniciativas sin ver: próximo inicio como mínimo ${((initiativeNotBefore(now, 3, false, relation) - now) / HOUR).toFixed(0)} h después.`)
