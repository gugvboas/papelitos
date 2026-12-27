import cookie from '@fastify/cookie'
import fastifyStatic from '@fastify/static'
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { Db } from './db.ts'
import { inviteOrigin, type ServerEnv } from './env.ts'
import { ApiError } from './errors.ts'
import { SECURITY_HEADERS } from './headers.ts'
import { RateLimit } from './rateLimit.ts'
import { Rooms } from './rooms.ts'

const COOKIE = 'papelitos_sessao'
const COOKIE_MAX_AGE = 30 * 24 * 60 * 60

export interface AppOptions {
  db: Db
  env: Pick<ServerEnv, 'publicOrigin' | 'trustProxy'>
  distDir?: string
  now?: () => number
}

export async function buildApp({ db, env, distDir, now = Date.now }: AppOptions): Promise<FastifyInstance> {
  // Sem logger de requisições: nomes e palavras nunca vão para registros.
  const app = Fastify({ trustProxy: env.trustProxy, bodyLimit: 8 * 1024 })
  const rooms = new Rooms(db, now)
  // Os convidados de uma festa dividem o mesmo IP, então só tentativas erradas contam.
  const badCodes = new RateLimit(db, 'codigo', 40, 60_000, now)
  const creations = new RateLimit(db, 'criar', 30, 60 * 60_000, now)
  const sessions = new RateLimit(db, 'sessao', 300, 60 * 60_000, now)

  await app.register(cookie)

  app.addHook('onRequest', async (req, reply) => {
    reply.headers(SECURITY_HEADERS)
    if (!req.url.startsWith('/api/')) return
    reply.header('cache-control', 'no-store')
    const { origin } = req.headers
    if (origin && req.method !== 'GET') {
      const allowed = [env.publicOrigin, `${req.protocol}://${req.host}`]
      const sameHost = URL.canParse(origin) && new URL(origin).host === req.host
      if (!allowed.includes(origin) && !sameHost) throw new ApiError(403, 'bad_origin', 'Origem não permitida.')
    }
  })

  app.setErrorHandler((err: Error & { statusCode?: number }, _req, reply) => {
    if (err instanceof ApiError) {
      return reply.code(err.status).send({ code: err.code, message: err.message, ...err.extra })
    }
    const status = err.statusCode && err.statusCode < 500 ? err.statusCode : 500
    if (status === 500) console.error('Erro interno:', err.name, err.stack?.split('\n').slice(1, 4).join('\n'))
    const message = status === 413 ? 'Conteúdo grande demais.' : status < 500 ? 'Requisição inválida.' : 'Algo falhou no servidor. Tente de novo.'
    return reply.code(status).send({ code: status === 500 ? 'internal' : 'invalid', message })
  })

  const session = async (req: FastifyRequest): Promise<number> => {
    const id = await rooms.findSession(req.cookies[COOKIE])
    if (id === null) throw new ApiError(401, 'no_session', 'Sessão ausente. Recarregue a página.')
    return id
  }
  /**
   * Barra varredura de códigos sem punir o grupo: só código inexistente conta.
   * Quem estourou o limite também não descobre se um código existe. Membros não pagam consulta extra.
   */
  const guarded = async <T>(req: FastifyRequest, fn: (session: number) => Promise<T>): Promise<T> => {
    const s = await session(req)
    try {
      return await fn(s)
    } catch (e) {
      if (e instanceof ApiError && e.code === 'room_not_found') await badCodes.hit(req.ip)
      else if (e instanceof ApiError && ['not_member', 'room_ended', 'room_expired'].includes(e.code)) await badCodes.check(req.ip)
      throw e
    }
  }
  type P = { Params: { code: string; id: string } }
  const done = (reply: FastifyReply) => reply.code(204).send()

  // A sessão nasce antes de criar ou entrar, para que reenvios não dupliquem nada.
  app.post('/api/session', async (req, reply) => {
    if ((await rooms.findSession(req.cookies[COOKIE])) === null) {
      await sessions.hit(req.ip)
      reply.setCookie(COOKIE, await rooms.createSession(), {
        path: '/', httpOnly: true, sameSite: 'lax', maxAge: COOKIE_MAX_AGE,
        secure: env.publicOrigin ? env.publicOrigin.startsWith('https:') : req.protocol === 'https',
      })
    }
    return done(reply)
  })

  app.post('/api/rooms', async (req) => {
    const s = await session(req)
    await creations.hit(req.ip)
    await rooms.cleanup()
    return rooms.create(s, req.body)
  })

  app.get<P>('/api/rooms/:code', async (req) =>
    guarded(req, (s) => rooms.view(s, req.params.code, inviteOrigin(env.publicOrigin, req.protocol, req.host))))
  app.post<P>('/api/rooms/:code/join', async (req, reply) => {
    await badCodes.check(req.ip)
    await guarded(req, (s) => rooms.join(s, req.params.code, req.body))
    return done(reply)
  })
  app.post<P>('/api/rooms/:code/members', async (req, reply) => {
    await guarded(req, (s) => rooms.addGuest(s, req.params.code, req.body))
    return done(reply)
  })
  app.get<P>('/api/rooms/:code/words', async (req) =>
    guarded(req, async (s) => ({ words: await rooms.myWords(s, req.params.code) })))
  app.put<P>('/api/rooms/:code/words', async (req, reply) => {
    await guarded(req, (s) => rooms.saveWords(s, req.params.code, req.body))
    return done(reply)
  })
  app.put<P>('/api/rooms/:code/settings', async (req, reply) => {
    await guarded(req, (s) => rooms.updateSettings(s, req.params.code, req.body))
    return done(reply)
  })
  app.post<P>('/api/rooms/:code/teams/shuffle', async (req, reply) => {
    await guarded(req, (s) => rooms.shuffleTeams(s, req.params.code))
    return done(reply)
  })
  app.patch<P>('/api/rooms/:code/members/:id', async (req, reply) => {
    await guarded(req, (s) => rooms.moveMember(s, req.params.code, req.params.id, req.body))
    return done(reply)
  })
  app.delete<P>('/api/rooms/:code/members/:id', async (req, reply) => {
    await guarded(req, (s) => rooms.removeMember(s, req.params.code, req.params.id))
    return done(reply)
  })
  app.post<P>('/api/rooms/:code/close', async (req) =>
    guarded(req, (s) => rooms.close(s, req.params.code)))
  app.get<P>('/api/rooms/:code/package', async (req) =>
    guarded(req, (s) => rooms.package(s, req.params.code)))
  app.post<P>('/api/rooms/:code/end', async (req, reply) => {
    await guarded(req, (s) => rooms.end(s, req.params.code))
    return done(reply)
  })
  app.get('/api/health', async () => ({ ok: true }))
  // Chamada diária agendada. Só apaga o que já expirou, então pode ser pública.
  app.get('/api/cleanup', async (_req, reply) => {
    await rooms.cleanup()
    return done(reply)
  })

  const hasWeb = distDir !== undefined && existsSync(join(distDir, 'index.html'))
  if (hasWeb) {
    await app.register(fastifyStatic, {
      root: distDir,
      cacheControl: false,
      setHeaders: (reply, path) => {
        // Só arquivos com hash no nome podem ser guardados para sempre.
        const hashed = path.includes('/assets/')
        reply.header('cache-control', hashed ? 'public, max-age=31536000, immutable' : 'no-cache')
      },
    })
  }
  app.setNotFoundHandler((req, reply) => {
    const isPage = hasWeb && req.method === 'GET' && !req.url.startsWith('/api/') && !req.url.startsWith('/assets/')
    if (isPage) return reply.sendFile('index.html')
    return reply.code(404).send({ code: 'not_found', message: 'Não encontrado.' })
  })

  return app
}
