import cookie from '@fastify/cookie'
import fastifyStatic from '@fastify/static'
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { Db } from './db.ts'
import { inviteOrigin, type ServerEnv } from './env.ts'
import { ApiError } from './errors.ts'
import { RateLimit } from './rateLimit.ts'
import { Rooms } from './rooms.ts'

const COOKIE = 'pista_sessao'
const COOKIE_MAX_AGE = 30 * 24 * 60 * 60

export interface AppOptions {
  db: Db
  env: Pick<ServerEnv, 'publicOrigin' | 'trustProxy'>
  distDir?: string
  now?: () => number
}

const CSP = [
  "default-src 'self'", "img-src 'self' data:", "style-src 'self' 'unsafe-inline'", "object-src 'none'",
  "base-uri 'none'", "form-action 'self'", "frame-ancestors 'none'",
].join('; ')

export async function buildApp({ db, env, distDir, now = Date.now }: AppOptions): Promise<FastifyInstance> {
  // Sem logger de requisições: nomes e palavras nunca vão para registros.
  const app = Fastify({ trustProxy: env.trustProxy, bodyLimit: 8 * 1024 })
  const rooms = new Rooms(db, now)
  // Os convidados de uma festa dividem o mesmo IP, então só tentativas erradas contam.
  const badCodes = new RateLimit(40, 60_000, now)
  const creations = new RateLimit(30, 60 * 60_000, now)
  const sessions = new RateLimit(300, 60 * 60_000, now)

  await app.register(cookie)

  app.addHook('onRequest', async (req, reply) => {
    reply.headers({
      'content-security-policy': CSP,
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
    })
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

  const session = (req: FastifyRequest): number => {
    const id = rooms.findSession(req.cookies[COOKIE])
    if (id === null) throw new ApiError(401, 'no_session', 'Sessão ausente. Recarregue a página.')
    return id
  }
  /** Conta apenas códigos inexistentes, para barrar varredura sem punir o grupo. */
  const guarded = <T>(req: FastifyRequest, fn: () => T): T => {
    badCodes.check(req.ip)
    try {
      return fn()
    } catch (e) {
      if (e instanceof ApiError && e.code === 'room_not_found') badCodes.count(req.ip)
      throw e
    }
  }
  type P = { Params: { code: string; id: string } }
  const done = (reply: FastifyReply) => reply.code(204).send()

  // A sessão nasce antes de criar ou entrar, para que reenvios não dupliquem nada.
  app.post('/api/session', async (req, reply) => {
    if (rooms.findSession(req.cookies[COOKIE]) === null) {
      sessions.check(req.ip)
      sessions.count(req.ip)
      reply.setCookie(COOKIE, rooms.createSession(), {
        path: '/', httpOnly: true, sameSite: 'lax', maxAge: COOKIE_MAX_AGE,
        secure: env.publicOrigin ? env.publicOrigin.startsWith('https:') : req.protocol === 'https',
      })
    }
    return done(reply)
  })

  app.post('/api/rooms', async (req) => {
    const s = session(req)
    creations.check(req.ip)
    const out = rooms.create(s, req.body)
    creations.count(req.ip)
    return out
  })

  app.get<P>('/api/rooms/:code', async (req) =>
    guarded(req, () => rooms.view(session(req), req.params.code, inviteOrigin(env.publicOrigin, req.protocol, req.host))))
  app.post<P>('/api/rooms/:code/join', async (req, reply) => {
    guarded(req, () => rooms.join(session(req), req.params.code, req.body))
    return done(reply)
  })
  app.get<P>('/api/rooms/:code/words', async (req) =>
    guarded(req, () => ({ words: rooms.myWords(session(req), req.params.code) })))
  app.put<P>('/api/rooms/:code/words', async (req, reply) => {
    guarded(req, () => rooms.saveWords(session(req), req.params.code, req.body))
    return done(reply)
  })
  app.put<P>('/api/rooms/:code/settings', async (req, reply) => {
    guarded(req, () => rooms.updateSettings(session(req), req.params.code, req.body))
    return done(reply)
  })
  app.post<P>('/api/rooms/:code/teams/shuffle', async (req, reply) => {
    guarded(req, () => rooms.shuffleTeams(session(req), req.params.code))
    return done(reply)
  })
  app.patch<P>('/api/rooms/:code/members/:id', async (req, reply) => {
    guarded(req, () => rooms.moveMember(session(req), req.params.code, req.params.id, req.body))
    return done(reply)
  })
  app.delete<P>('/api/rooms/:code/members/:id', async (req, reply) => {
    guarded(req, () => rooms.removeMember(session(req), req.params.code, req.params.id))
    return done(reply)
  })
  app.post<P>('/api/rooms/:code/close', async (req) =>
    guarded(req, () => rooms.close(session(req), req.params.code)))
  app.get<P>('/api/rooms/:code/package', async (req) =>
    guarded(req, () => rooms.package(session(req), req.params.code)))
  app.post<P>('/api/rooms/:code/end', async (req, reply) => {
    guarded(req, () => rooms.end(session(req), req.params.code))
    return done(reply)
  })
  app.get('/api/health', async () => ({ ok: true }))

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

  rooms.cleanup()
  const timer = setInterval(() => {
    rooms.cleanup()
    for (const l of [badCodes, creations, sessions]) l.sweep()
  }, 15 * 60_000)
  timer.unref()
  app.addHook('onClose', async () => {
    clearInterval(timer)
    db.close()
  })
  return app
}
