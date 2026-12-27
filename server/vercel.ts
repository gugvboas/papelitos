// Entrada da função na Vercel. A interface é servida como arquivo estático pela CDN.
import { attachDatabasePool } from '@vercel/functions'
import type { FastifyInstance } from 'fastify'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { buildApp } from './app.ts'
import { openPostgres } from './db.ts'
import { readEnv } from './env.ts'

async function start(): Promise<FastifyInstance> {
  const env = readEnv()
  if (!env.databaseUrl) throw new Error('DATABASE_URL ausente')
  const db = await openPostgres(env.databaseUrl, attachDatabasePool)
  // A borda da Vercel reescreve os cabeçalhos X-Forwarded-*, então são confiáveis.
  const app = await buildApp({ db, env: { ...env, trustProxy: true } })
  await app.ready()
  return app
}

let app: Promise<FastifyInstance> | null = null

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  try {
    const ready = await (app ??= start())
    ready.server.emit('request', req, res)
  } catch (e) {
    app = null
    console.error('Falha ao iniciar:', e instanceof Error ? e.message : e)
    res.writeHead(503, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
    res.end(JSON.stringify({ code: 'unavailable', message: 'O servidor está fora do ar. Tente de novo em instantes.' }))
  }
}
