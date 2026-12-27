import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { buildApp } from './app.ts'
import { openEmbedded, openPostgres } from './db.ts'
import { inviteOrigin, readEnv } from './env.ts'

const env = readEnv()
if (!env.databaseUrl && process.env.NODE_ENV === 'production') {
  console.error('Defina DATABASE_URL com a conexão do Postgres.')
  process.exit(1)
}
if (!env.databaseUrl && env.dataDir) mkdirSync(env.dataDir, { recursive: true })
const db = env.databaseUrl ? await openPostgres(env.databaseUrl) : await openEmbedded(env.dataDir)
const app = await buildApp({ db, env, distDir: resolve(import.meta.dirname, '../dist') })
app.addHook('onClose', () => db.close())
await app.listen({ port: env.port, host: env.host })

console.log(`No ar na porta ${env.port}. Convites: ${inviteOrigin(env.publicOrigin, 'http', `localhost:${env.port}`) ?? 'sem endereço alcançável'}`)

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => void app.close().then(() => process.exit(0)))
}
