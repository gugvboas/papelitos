import type { FastifyInstance } from 'fastify'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { buildApp } from '../../server/app.ts'
import { openDb } from '../../server/db.ts'
import { inviteOrigin } from '../../server/env.ts'
import { uniformRules } from '../../shared/rules.ts'
import type { GamePackage, RoomView } from '../../shared/types.ts'
import { FREE, NONE } from './helpers.ts'

let app: FastifyInstance
let now = 0
let dir: string
const start = () => buildApp({
  db: openDb(join(dir, 'teste.db')), env: { publicOrigin: 'https://pista.exemplo.com', trustProxy: false }, now: () => now,
})

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'papelitos-'))
  now = 1_800_000_000_000
  app = await start()
})
afterEach(async () => {
  await app.close()
  rmSync(dir, { recursive: true })
})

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
    expect(pkg.rules).toHaveLength(4)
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
    expect((await host.req('POST', `${url}/end`, undefined, { origin: 'https://pista.exemplo.com' })).status).toBe(204)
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
  })
})

describe('fim da sala', () => {
  it('encerrar apaga os dados e inativa o convite', async () => {
    const { host, url, guests } = await fullRoom()
    await host.req('POST', `${url}/end`)
    expect((await guests[0]!.req('GET', url)).body.code).toBe('room_ended')
    const db = openDb(join(dir, 'teste.db'))
    for (const t of ['members', 'words']) expect(db.prepare(`SELECT count(*) n FROM ${t}`).get()!.n).toBe(0)
    db.close()
  })

  it('expira após 24 horas sem uso', async () => {
    const { host, url } = await fullRoom()
    now += 24 * 60 * 60 * 1000 + 1
    expect((await host.req('GET', url)).body.code).toBe('room_expired')
    await app.close()
    app = await start()
    const db = openDb(join(dir, 'teste.db'))
    expect(db.prepare('SELECT count(*) n FROM words').get()!.n).toBe(0)
    db.close()
  })
})

it('convite nunca aponta para loopback', () => {
  expect(inviteOrigin('https://pista.exemplo.com', 'http', 'localhost:3000')).toBe('https://pista.exemplo.com')
  expect(inviteOrigin(null, 'http', '192.168.0.9:3000')).toBe('http://192.168.0.9:3000')
  expect(inviteOrigin(null, 'http', 'localhost:3000') ?? '').not.toMatch(/localhost|127\./)
})
