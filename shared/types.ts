import type { RoundRules } from './rules.ts'

export type TeamIndex = 0 | 1

export interface Card { id: string; text: string }
export interface Player { id: string; name: string }

/** Pacote congelado no fechamento da sala. Nunca contém autoria. */
export interface GamePackage {
  version: 1
  gameId: string
  roomCode: string
  turnSeconds: number
  rules: RoundRules
  teams: [{ name: string; players: Player[] }, { name: string; players: Player[] }]
  /** Sorteios do servidor: recuperar o pacote nunca sorteia outra partida. */
  startingTeam: TeamIndex
  queues: [string[], string[]]
  cards: Card[]
}

export interface RoomSettings {
  turnSeconds: number
  rules: RoundRules
  teamNames: [string, string]
}

export interface MemberView {
  id: string
  name: string
  team: TeamIndex
  ready: boolean
  isHost: boolean
  /** Inscrita pelo aparelho de quem consulta, sem celular próprio. */
  addedByMe: boolean
}

export interface RoomView extends RoomSettings {
  code: string
  phase: 'open' | 'closed'
  hostName: string
  wordsPerPerson: number
  members: MemberView[]
  /** Papéis de quem consulta. */
  isHost: boolean
  meId: string | null
  /** Só para o anfitrião; null quando não há endereço alcançável por outros celulares. */
  inviteUrl: string | null
}

/** Inscrição de quem usa um celular emprestado: nome e palavras de uma vez. */
export interface AddGuestInput {
  requestId: string
  name: string
  words: string[]
}

export interface CreateRoomInput extends RoomSettings {
  requestId: string
  hostName: string
  hostPlays: boolean
  wordsPerPerson: number
}
