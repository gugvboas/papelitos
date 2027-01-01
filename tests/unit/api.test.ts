import type { FastifyInstance } from 'fastify'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { buildApp } from '../../server/app.ts'
import { openEmbedded, openPostgres, type Db } from '../../server/db.ts'
import { inviteOrigin, readEnv } from '../../server/env.ts'
import { uniformRules } from '../../shared/rules.ts'
import type { GamePackage, RoomView } from '../../shared/types.ts'
import { FREE, NONE } from './helpers.ts'

// Banco embutido por padrão. Com TEST_DATABASE_URL, roda contra um Postgres com conexões simultâneas.
const url = process.env.TEST_DATABASE_URL
let db: Db
let app: FastifyInstance
let now = 0
const start = () => buildApp({ db, env: { publicOrigin: 'https://papelitos.exemplo.com', trustProxy: false }, now: () => now })
const countRows = async (table: string) => (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table}`))[0]!.n

beforeAll(async () => { db = url ? await openPostgres(url) : await openEmbedded() })
afterAll(() => db.close())
beforeEach(async () => {
  now = 1_800_000_000_000
  await db.query('TRUNCATE sessions, rooms, members, words, rate_limits CASCADE')
  app = await start()
})
afterEach(() => app.close())

class Client {
  cookie = ''
  setCookie = ''
  /** Tudo o que este navegador recebeu, para procurar vazamentos. */
  traffic = ''
  async open() {
    const r = await app.inject({ method: 'POST', url: '/api/session' })
    this.setCookie = String(r.headers['set-cookie'])
    this.cookie = this.setCookie.split(';')[0]!
    return this
  }
  async req(method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, payload?: object, headers = {}) {
    const r = await app.inject({ method, url: `/api${url}`, headers: { cookie: this.cookie, ...headers }, ...(payload && { payload }) })
    this.traffic += r.body
    return { status: r.statusCode, body: r.body ? r.json() : null }
  }
}

const settings = { turnSeconds: 60, rules: uniformRules(FREE), teamNames: ['Coral', 'Turquesa'] }
const createInput = { requestId: 'pedido-1', hostName: 'Gu', hostPlays: true, wordsPerPerson: 3, ...settings }

async function room(over = {}) {
  const host = await new Client().open()
  const { body } = await host.req('POST', '/rooms', { ...createInput, ...over })
  return { host, code: body.code as string, url: `/rooms/${body.code}` }
}
async function guest(url: string, name: string) {
  const c = await new Client().open()
  expect((await c.req('POST', `${url}/join`, { name })).status).toBe(204)
  return c
}
const wordsOf = (name: string) => [1, 2, 3].map((i) => `segredo-${name}-${i}`)
const submit = (c: Client, url: string, name: string) => c.req('PUT', `${url}/words`, { words: wordsOf(name) })

async function fullRoom() {
  const r = await room()
  const guests = [] as Client[]
  for (const n of ['Ju', 'Bia', 'Leo']) guests.push(await guest(r.url, n))
  await submit(r.host, r.url, 'Gu')
  for (const [i, n] of ['Ju', 'Bia', 'Leo'].entries()) await submit(guests[i]!, r.url, n)
  return { ...r, guests }
}

describe('coleta', () => {
  it('quatro pessoas, dois times válidos e doze papelitos sem autoria', async () => {
    const { host, url } = await fullRoom()
    const view = (await host.req('GET', url)).body as RoomView
    expect(view.members.map((m) => m.team).sort()).toEqual([0, 0, 1, 1])
    const pkg = (await host.req('POST', `${url}/close`)).body as GamePackage
    expect(pkg.cards).toHaveLength(12)
    expect(pkg.cards.every((c) => Object.keys(c).sort().join() === 'id,text')).toBe(true)
    expect(pkg.rules).toHaveLength(5)
  })

  it('fechar de novo, recuperar e reiniciar o servidor devolvem o mesmo pacote', async () => {
    const { host, url } = await fullRoom()
    const first = (await host.req('POST', `${url}/close`)).body
    expect((await host.req('POST', `${url}/close`)).body).toEqual(first)
    await app.close()
    app = await start()
    expect((await host.req('GET', `${url}/package`)).body).toEqual(first)
  })

  it('bloqueia o fechamento e diz quem falta', async () => {
    const { host, url } = await room()
    await guest(url, 'Ju')
    const r = await host.req('POST', `${url}/close`)
    expect(r.status).toBe(409)
    expect(r.body.message).toContain('Gu e Ju')
  })

  it('anfitrião só organizador não é participante nem envia palavras', async () => {
    const { host, url } = await room({ hostPlays: false })
    const view = (await host.req('GET', url)).body as RoomView
    expect(view).toMatchObject({ isHost: true, meId: null, members: [] })
    expect((await submit(host, url, 'Gu')).status).toBe(403)
    expect((await host.req('POST', `${url}/join`, { name: 'Gu' })).status).toBe(409)
  })

  it('criação, entrada e envio repetidos não duplicam', async () => {
    const { host, code, url } = await room()
    expect((await host.req('POST', '/rooms', createInput)).body.code).toBe(code)
    const ju = await guest(url, 'Ju')
    await Promise.all([1, 2, 3].map(() => ju.req('POST', `${url}/join`, { name: 'Ju' })))
    await Promise.all([1, 2, 3].map(() => submit(ju, url, 'Ju')))
    expect(((await host.req('GET', url)).body as RoomView).members).toHaveLength(2)
    expect((await ju.req('GET', `${url}/words`)).body.words).toEqual(wordsOf('Ju'))
  })

  it('valida palavras sem revelar coincidências com outras pessoas', async () => {
    const { host, url } = await room()
    const ju = await guest(url, 'Ju')
    await submit(host, url, 'Gu')
    expect((await submit(ju, url, 'Gu')).status).toBe(204)
    const bad = await ju.req('PUT', `${url}/words`, { words: ['a', ' A ', ''] })
    expect(bad.status).toBe(400)
    expect(bad.body.problems).toEqual([null, 'duplicate', 'empty'])
    expect((await ju.req('GET', `${url}/words`)).body.words).toEqual(wordsOf('Gu'))
    expect((await ju.req('PUT', `${url}/words`, { words: ['a'] })).status).toBe(400)
  })

  it('sugere outro nome quando já está em uso', async () => {
    const { url } = await room()
    const c = await new Client().open()
    expect((await c.req('POST', `${url}/join`, { name: ' gU ' })).body.suggestion).toBe('gU 2')
  })

  it('depois do fechamento recusa edição e entrada', async () => {
    const { host, url, guests } = await fullRoom()
    await host.req('POST', `${url}/close`)
    expect((await submit(guests[0]!, url, 'Nova')).body.code).toBe('room_closed')
    const late = await new Client().open()
    expect((await late.req('POST', `${url}/join`, { name: 'Tarde' })).status).toBe(409)
    expect((await host.req('PUT', `${url}/settings`, settings)).status).toBe(409)
  })

  it('sorteio equilibra grupo ímpar e remover descarta a pessoa', async () => {
    const { host, url } = await room()
    for (const n of ['a', 'b', 'c', 'd']) await guest(url, n)
    await host.req('POST', `${url}/teams/shuffle`)
    let { members } = (await host.req('GET', url)).body as RoomView
    const zeros = members.filter((m) => m.team === 0).length
    expect([2, 3]).toContain(zeros)
    await host.req('DELETE', `${url}/members/${members.at(-1)!.id}`)
    ;({ members } = (await host.req('GET', url)).body as RoomView)
    expect(members).toHaveLength(4)
  })
})

describe('celular emprestado', () => {
  const lend = (c: Client, url: string, name: string, requestId = `pedido-${name}`) =>
    c.req('POST', `${url}/members`, { requestId, name, words: wordsOf(name) })
  const viewOf = async (c: Client, url: string) => (await c.req('GET', url)).body as RoomView

  it('uma sala inteira com dois celulares, e as palavras de quem pegou emprestado não voltam', async () => {
    const { host, url } = await room()
    const ju = await guest(url, 'Ju')
    await submit(host, url, 'Gu')
    await submit(ju, url, 'Ju')
    expect((await lend(host, url, 'Bia')).status).toBe(204)
    expect((await lend(ju, url, 'Leo')).status).toBe(204)
    const { members } = await viewOf(ju, url)
    expect(members.map((m) => [m.name, m.ready, m.addedByMe])).toEqual([
      ['Gu', true, false], ['Ju', true, false], ['Bia', true, false], ['Leo', true, true],
    ])
    expect((await ju.req('GET', `${url}/words`)).body.words).toEqual(wordsOf('Ju'))
    const pkg = (await host.req('POST', `${url}/close`)).body as GamePackage
    expect(pkg.cards).toHaveLength(12)
    expect(pkg.teams.flatMap((t) => t.players.map((p) => p.name)).sort()).toEqual(['Bia', 'Gu', 'Ju', 'Leo'])
    expect(ju.traffic).not.toContain('segredo-Leo')
    expect((await lend(ju, url, 'Tarde')).body.code).toBe('room_closed')
  })

  it('reenvio não duplica, nome repetido sugere outro e palavras inválidas não inscrevem ninguém', async () => {
    const { host, url } = await room({ hostPlays: false })
    const all = await Promise.all([1, 2, 3].map(() => lend(host, url, 'Bia')))
    expect(all.map((r) => r.status)).toEqual([204, 204, 204])
    expect((await lend(host, url, 'bia', 'outro-pedido')).body.suggestion).toBe('bia 2')
    const bad = await host.req('POST', `${url}/members`, { requestId: 'pedido-ruim', name: 'Leo', words: ['a', 'A', ''] })
    expect(bad.body.problems).toEqual([null, 'duplicate', 'empty'])
    expect((await viewOf(host, url)).members.map((m) => m.name)).toEqual(['Bia'])
  })

  it('só quem está na sala empresta, e cada um remove só quem inscreveu', async () => {
    const { host, url } = await room()
    const ju = await guest(url, 'Ju')
    const rui = await guest(url, 'Rui')
    const outsider = await new Client().open()
    expect((await lend(outsider, url, 'Intruso')).status).toBe(403)
    await lend(ju, url, 'Leo')
    const id = (await viewOf(ju, url)).members.find((m) => m.name === 'Leo')!.id
    expect((await rui.req('DELETE', `${url}/members/${id}`)).status).toBe(403)
    expect((await ju.req('DELETE', `${url}/members/${id}`)).status).toBe(204)
    expect(await countRows('words')).toBe(0)
    // Remover o dono do aparelho mantém quem entrou por ele, mas ele perde o acesso.
    await lend(ju, url, 'Leo', 'segunda-vez')
    const { members } = await viewOf(host, url)
    await host.req('DELETE', `${url}/members/${members.find((m) => m.name === 'Ju')!.id}`)
    expect((await ju.req('DELETE', `${url}/members/${members.find((m) => m.name === 'Leo')!.id}`)).status).toBe(403)
    expect((await viewOf(host, url)).members.map((m) => m.name)).toEqual(['Gu', 'Rui', 'Leo'])
  })
})

describe('requisições simultâneas', () => {
  it('criar, entrar e fechar em paralelo não duplicam nada', async () => {
    const host = await new Client().open()
    const created = await Promise.all(Array.from({ length: 6 }, () => host.req('POST', '/rooms', createInput)))
    expect(new Set(created.map((r) => r.body.code)).size).toBe(1)
    const roomUrl = `/rooms/${created[0]!.body.code}`

    const people = await Promise.all(Array.from({ length: 7 }, () => new Client().open()))
    const joins = await Promise.all(people.map((p) => p.req('POST', `${roomUrl}/join`, { name: 'Ju' })))
    expect(joins.map((r) => r.status).sort()).toEqual([204, ...Array(6).fill(409)])
    await Promise.all(people.map((p, i) => p.req('POST', `${roomUrl}/join`, { name: `p${i}` })))
    const { members } = (await host.req('GET', roomUrl)).body as RoomView
    expect(members).toHaveLength(8)
    expect(members.filter((m) => m.team === 0)).toHaveLength(4)

    await Promise.all([host, ...people].map((p, i) => submit(p, roomUrl, `n${i}`)))
    // Edições disputam com o fechamento: ou entram inteiras no pacote, ou são recusadas.
    const [edits, closes] = await Promise.all([
      Promise.all(people.map((p, i) => submit(p, roomUrl, `editado${i}`))),
      Promise.all([1, 2, 3].map(() => host.req('POST', `${roomUrl}/close`))),
    ])
    const pkg = closes[0]!.body as GamePackage
    for (const c of closes) expect(c.body).toEqual(pkg)
    expect(pkg.cards).toHaveLength(24)
    edits.forEach((e, i) => {
      const inside = pkg.cards.filter((c) => c.text.startsWith(`segredo-editado${i}-`)).length
      expect(inside).toBe(e.status === 204 ? 3 : 0)
    })
  })
})

describe('permissões', () => {
  it('convidado não recebe palavras alheias nem poderes de anfitrião', async () => {
    const { host, url, guests } = await fullRoom()
    const ju = guests[0]!
    const id = ((await host.req('GET', url)).body as RoomView).members[0]!.id
    const attempts = [
      ju.req('POST', `${url}/close`), ju.req('GET', `${url}/package`), ju.req('POST', `${url}/end`),
      ju.req('POST', `${url}/teams/shuffle`), ju.req('PUT', `${url}/settings`, settings),
      ju.req('DELETE', `${url}/members/${id}`), ju.req('PATCH', `${url}/members/${id}`, { team: 1 }),
    ]
    for (const r of await Promise.all(attempts)) expect(r.status).toBe(403)
    await ju.req('GET', url)
    await ju.req('GET', `${url}/words`)
    await host.req('POST', `${url}/close`)
    await ju.req('GET', url)
    expect((await ju.req('GET', `${url}/package`)).status).toBe(403)
    for (const other of ['Gu', 'Bia', 'Leo']) expect(ju.traffic).not.toContain(`segredo-${other}`)
    expect(((await ju.req('GET', url)).body as RoomView).inviteUrl).toBeNull()
  })

  it('estranho com o código não lê a sala; sem sessão nada funciona', async () => {
    const { url } = await room()
    const out = await new Client().open()
    expect((await out.req('GET', url)).body.code).toBe('not_member')
    expect((await new Client().req('GET', url)).status).toBe(401)
  })

  it('cookie restrito e origem estranha recusada', async () => {
    const { host, url } = await room()
    for (const flag of ['HttpOnly', 'Secure', 'SameSite=Lax']) expect(host.setCookie).toContain(flag)
    expect((await host.req('POST', `${url}/end`, undefined, { origin: 'https://mal.exemplo' })).status).toBe(403)
    expect((await host.req('POST', `${url}/end`, undefined, { origin: 'https://papelitos.exemplo.com' })).status).toBe(204)
  })

  it('rejeita regras inválidas e corpo grande', async () => {
    const host = await new Client().open()
    const bad = uniformRules({ ...NONE, costPoints: 2 })
    expect((await host.req('POST', '/rooms', { ...createInput, rules: bad })).status).toBe(400)
    expect((await host.req('POST', '/rooms', { ...createInput, hostName: 'x'.repeat(9000) })).status).toBe(413)
  })

  it('limita a varredura de códigos', async () => {
    const c = await new Client().open()
    let last = 0
    for (let i = 0; i < 41; i++) last = (await c.req('GET', '/rooms/ZZZZZ9')).status
    expect(last).toBe(429)
    // Bloqueado, também não descobre se um código existe; quem já é da sala continua normal.
    const { host, url: real } = await room()
    expect((await c.req('GET', real)).status).toBe(429)
    expect((await c.req('POST', `${real}/join`, { name: 'x' })).status).toBe(429)
    expect((await host.req('GET', real)).status).toBe(200)
    now += 61_000
    expect((await c.req('POST', `${real}/join`, { name: 'x' })).status).toBe(204)
  })
})

describe('fim da sala', () => {
  it('encerrar apaga os dados e inativa o convite', async () => {
    const { host, url, guests } = await fullRoom()
    await host.req('POST', `${url}/end`)
    expect((await guests[0]!.req('GET', url)).body.code).toBe('room_ended')
    for (const t of ['members', 'words']) expect(await countRows(t)).toBe(0)
  })

  it('expira após 24 horas sem uso', async () => {
    const { host, url } = await fullRoom()
    now += 24 * 60 * 60 * 1000 + 1
    expect((await host.req('GET', url)).body.code).toBe('room_expired')
    expect(await countRows('words')).toBe(12)
    expect((await host.req('GET', '/cleanup')).status).toBe(204)
    expect(await countRows('words')).toBe(0)
  })
})

it('convite nunca aponta para loopback', () => {
  expect(inviteOrigin('https://papelitos.exemplo.com', 'http', 'localhost:3000')).toBe('https://papelitos.exemplo.com')
  expect(inviteOrigin(null, 'http', '192.168.0.9:3000')).toBe('http://192.168.0.9:3000')
  expect(inviteOrigin(null, 'http', 'localhost:3000') ?? '').not.toMatch(/localhost|127\./)
})

it('na Vercel, o convite usa o domínio de produção', () => {
  const vercel = { VERCEL_PROJECT_PRODUCTION_URL: 'papelitos.vercel.app' }
  expect(readEnv({ ...vercel, VERCEL_ENV: 'production' }).publicOrigin).toBe('https://papelitos.vercel.app')
  expect(readEnv({ ...vercel, VERCEL_ENV: 'preview' }).publicOrigin).toBeNull()
})
