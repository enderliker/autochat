export interface Clock {
  now(): number
  delay(ms: number): number
}

export function systemClock(savedTime: number, scale = 1): Clock {
  const start = Date.now()
  const anchor = Math.max(start, savedTime)
  return scale > 1
    ? { now: () => anchor + (Date.now() - start) * scale, delay: ms => ms / scale }
    : { now: Date.now, delay: ms => ms }
}

export const clamp = (value: number, min = 0, max = 1): number => Math.max(min, Math.min(max, value))
export const between = (random: () => number, min: number, max: number): number => min + (max - min) * random()
