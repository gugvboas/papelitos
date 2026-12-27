import { ApiError } from './errors.ts'

/** Janela fixa em memória. Suficiente para um único processo. */
export class RateLimit {
  private hits = new Map<string, { count: number; resetAt: number }>()
  private max: number
  private windowMs: number
  private now: () => number
  constructor(max: number, windowMs: number, now: () => number = Date.now) {
    this.max = max
    this.windowMs = windowMs
    this.now = now
  }

  private entry(key: string) {
    const e = this.hits.get(key)
    if (e && e.resetAt > this.now()) return e
    const fresh = { count: 0, resetAt: this.now() + this.windowMs }
    this.hits.set(key, fresh)
    return fresh
  }

  check(key: string): void {
    if (this.entry(key).count >= this.max) {
      throw new ApiError(429, 'too_many', 'Muitas tentativas seguidas. Espere um minuto e tente de novo.')
    }
  }
  count(key: string): void {
    this.entry(key).count++
  }
  sweep(): void {
    for (const [k, e] of this.hits) if (e.resetAt <= this.now()) this.hits.delete(k)
  }
}
