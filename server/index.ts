import { resolve } from 'node:path'
import { buildApp } from './app.ts'
import { openDb } from './db.ts'
import { inviteOrigin, readEnv } from './env.ts'

const env = readEnv()
const app = await buildApp({ db: openDb(env.databasePath), env, distDir: resolve(import.meta.dirname, '../dist') })
await app.listen({ port: env.port, host: env.host })

console.log(`No ar na porta ${env.port}. Convites: ${inviteOrigin(env.publicOrigin, 'http', `localhost:${env.port}`) ?? 'sem endereço alcançável'}`)
if (!env.publicOrigin && process.env.NODE_ENV === 'production') {
  console.warn('PUBLIC_ORIGIN não definido: o convite usa o endereço da requisição. Defina a URL HTTPS pública para uso real.')
}

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => void app.close().then(() => process.exit(0)))
}
