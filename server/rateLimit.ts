import { createHash } from 'node:crypto'
import type { Db } from './db.ts'
import { ApiError } from './errors.ts'

/** Janela fixa no banco: vale para todas as instâncias da função. Guarda só um hash do IP. */
export class RateLimit {
  private db: Db
  private name: string
  private max: number
  private windowMs: number
  private now: () => number
  constructor(db: Db, name: string, max: number, windowMs: number, now: () => number) {
    this.db = db
    this.name = name
    this.max = max
    this.windowMs = windowMs
    this.now = now
  }
  private key = (ip: string) => createHash('sha256').update(`${this.name}:${ip}`).digest('hex')
  private block = () => new ApiError(429, 'too_many', 'Muitas tentativas seguidas. Espere um pouco e tente de novo.')

  /** Falha se o limite já foi atingido, sem contar esta tentativa. */
  async check(ip: string): Promise<void> {
    const [row] = await this.db.query<{ count: number }>(
      'SELECT count FROM rate_limits WHERE key = $1 AND reset_at > $2', [this.key(ip), this.now()],
    )
    if (row && row.count >= this.max) throw this.block()
  }
  /** Conta esta tentativa e falha se ela passou do limite. */
  async hit(ip: string): Promise<void> {
    const now = this.now()
    const [row] = await this.db.query<{ count: number }>(
      `INSERT INTO rate_limits AS r (key, count, reset_at) VALUES ($1, 1, $2)
       ON CONFLICT (key) DO UPDATE SET
         count = CASE WHEN r.reset_at > $3 THEN r.count + 1 ELSE 1 END,
         reset_at = CASE WHEN r.reset_at > $3 THEN r.reset_at ELSE EXCLUDED.reset_at END
       RETURNING count`,
      [this.key(ip), now + this.windowMs, now],
    )
    if (row!.count > this.max) throw this.block()
  }
}
