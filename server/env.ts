import { networkInterfaces } from 'node:os'

export interface ServerEnv {
  port: number
  host: string
  /** Sem URL, usa o Postgres embutido em `dataDir`. */
  databaseUrl: string | null
  dataDir: string | undefined
  /** Endereço público usado no convite e no QR Code. Ex.: https://papelitos.exemplo.com */
  publicOrigin: string | null
  trustProxy: boolean | string
}

export function readEnv(e: NodeJS.ProcessEnv = process.env): ServerEnv {
  // Na Vercel, o convite usa sempre o endereço público de produção, que não pede login.
  const production = e.VERCEL_ENV === 'production' && e.VERCEL_PROJECT_PRODUCTION_URL
  const origin = e.PUBLIC_ORIGIN?.trim() || (production ? `https://${production}` : '')
  const proxy = e.TRUST_PROXY?.trim()
  return {
    port: Number(e.PORT ?? 3000),
    host: e.HOST ?? '0.0.0.0',
    databaseUrl: e.DATABASE_URL?.trim() || null,
    dataDir: e.DATA_DIR === 'memory' ? undefined : (e.DATA_DIR ?? 'data/pg'),
    publicOrigin: origin ? new URL(origin).origin : null,
    trustProxy: !proxy || proxy === 'false' ? false : proxy === 'true' ? true : proxy,
  }
}

const isLoopback = (hostname: string) =>
  hostname === 'localhost' || hostname === '::1' || hostname === '[::1]' || hostname.startsWith('127.')

function lanAddress(): string | null {
  for (const list of Object.values(networkInterfaces())) {
    for (const i of list ?? []) if (i.family === 'IPv4' && !i.internal) return i.address
  }
  return null
}

/** Origem do convite. Nunca devolve loopback, que não abre em outro celular. */
export function inviteOrigin(publicOrigin: string | null, protocol: string, host: string): string | null {
  const url = new URL(publicOrigin ?? `${protocol}://${host}`)
  if (!isLoopback(url.hostname)) return url.origin
  const lan = lanAddress()
  if (!lan) return null
  url.hostname = lan
  return url.origin
}
