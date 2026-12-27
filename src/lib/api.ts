import type { AddGuestInput, CreateRoomInput, GamePackage, RoomSettings, RoomView, TeamIndex } from '../../shared/types.ts'

export class RequestError extends Error {
  code: string
  extra: Record<string, unknown>
  constructor(code: string, message: string, extra: Record<string, unknown> = {}) {
    super(message)
    this.code = code
    this.extra = extra
  }
  /** O pedido pode ou não ter chegado: repetir é seguro e necessário. */
  get isNetwork() { return this.code === 'network' }
}

const TIMEOUT_MS = 10_000

async function send<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response
  let text: string
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers: body === undefined ? {} : { 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    text = await res.text()
  } catch {
    throw new RequestError('network', 'Sem conexão com o servidor. Confira a internet e tente de novo.')
  }
  let data: Record<string, unknown> = {}
  try {
    if (text) data = JSON.parse(text)
  } catch {
    // Resposta de proxy ou portal de Wi-Fi: trata como falha de rede.
    throw new RequestError('network', 'O servidor não respondeu direito. Tente de novo.')
  }
  if (!res.ok) {
    const { code, message, ...extra } = data
    if (!code) throw new RequestError('network', 'O servidor não respondeu direito. Tente de novo.')
    throw new RequestError(String(code), String(message), extra)
  }
  return data as T
}

let session: Promise<void> | null = null
const ensureSession = () =>
  (session ??= send<void>('POST', '/session').catch((e: unknown) => {
    session = null
    throw e
  }))

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  await ensureSession()
  try {
    return await send<T>(method, path, body)
  } catch (e) {
    if (!(e instanceof RequestError) || e.code !== 'no_session') throw e
    session = null
    await ensureSession()
    return send<T>(method, path, body)
  }
}

const room = (code: string, rest = '') => `/rooms/${encodeURIComponent(code)}${rest}`

export const api = {
  create: (input: CreateRoomInput) => call<{ code: string }>('POST', '/rooms', input),
  room: (code: string) => call<RoomView>('GET', room(code)),
  join: (code: string, name: string) => call<void>('POST', room(code, '/join'), { name }),
  addGuest: (code: string, input: AddGuestInput) => call<void>('POST', room(code, '/members'), input),
  words: (code: string) => call<{ words: string[] }>('GET', room(code, '/words')).then((r) => r.words),
  saveWords: (code: string, words: string[]) => call<void>('PUT', room(code, '/words'), { words }),
  settings: (code: string, s: RoomSettings) => call<void>('PUT', room(code, '/settings'), s),
  shuffleTeams: (code: string) => call<void>('POST', room(code, '/teams/shuffle')),
  move: (code: string, id: string, team: TeamIndex) => call<void>('PATCH', room(code, `/members/${id}`), { team }),
  remove: (code: string, id: string) => call<void>('DELETE', room(code, `/members/${id}`)),
  close: (code: string) => call<GamePackage>('POST', room(code, '/close')),
  end: (code: string) => call<void>('POST', room(code, '/end')),
}

export const messageOf = (e: unknown) => (e instanceof RequestError ? e.message : 'Algo deu errado. Tente de novo.')
