// Todas as constantes e padrões do jogo. Troque o nome da brincadeira aqui.
import type { SkipRule } from './rules.ts'

export const APP_NAME = 'Papelitos'
export const APP_TAGLINE = 'Cinco rodadas, as mesmas palavras, cada vez menos pistas.'

export interface RoundInfo {
  name: string
  /** Lembrete curto, exibido durante o turno. */
  hint: string
  can: string
  cannot: string
  /** O celular costuma ser largado: a palavra se esconde sozinha depois de lida. */
  autoHide?: true
}

/**
 * Ordem fixa por definição do jogo. Rodada nova entra no fim: cada partida dura o número
 * de rodadas que tinha ao ser criada, e as salvas antes dela não podem trocar de regra no meio.
 */
export const ROUNDS: readonly RoundInfo[] = [
  {
    name: 'Uma frase',
    hint: 'Uma única frase. Pode repetir.',
    can: 'Descreva a palavra em uma única frase e repita a mesma.',
    cannot: 'Não emende outra frase, não diga parte da resposta, não soletre, não dê iniciais e não faça gestos.',
  },
  {
    name: 'Uma palavra',
    hint: 'Uma única palavra. Pode repetir.',
    can: 'Escolha uma única palavra como pista e repita a mesma.',
    cannot: 'Não troque a pista, não complete com frase e não faça gestos.',
  },
  {
    name: 'Mímica',
    hint: 'Só gestos. Nenhum som.',
    can: 'Use movimentos do corpo e expressões faciais.',
    cannot: 'Não fale, não emita sons e não simule a palavra com os lábios.',
    autoHide: true,
  },
  {
    name: 'Som',
    hint: 'Só um barulho. Pode repetir.',
    can: 'Faça um barulho e repita quanto quiser.',
    cannot: 'Não use palavras, não cante letra, não aponte e não faça mímica.',
  },
  {
    name: 'Estátua',
    hint: 'Uma pose só. Parado, sem som.',
    can: 'Faça uma única pose, com expressão facial, e fique parado como uma estátua.',
    cannot: 'Não se mexa, não troque de pose, não fale e não emita sons.',
    autoHide: true,
  },
]
export const ROUND_COUNT = ROUNDS.length
/** Salas e partidas criadas antes da Estátua têm quatro rodadas e continuam valendo. */
export const MIN_ROUND_COUNT = 4

export const WORDS_PER_PERSON = { min: 1, max: 5, default: 3 } as const
export const TURN_SECONDS = { options: [30, 45, 60, 90], default: 60 } as const
export const SKIP_LIMIT = { min: 1, max: 10, default: 2 } as const
export const SKIP_COSTS = [0, 1, 2] as const
export const DEFAULT_SKIP_RULE: SkipRule = { mode: 'unlimited', limit: null, scope: null, costPoints: 0 }

export const MIN_PER_TEAM = 2
export const MAX_MEMBERS = 30
export const DEFAULT_TEAM_NAMES: [string, string] = ['Coral', 'Turquesa']

export const NAME_MAX = 24
export const TEAM_NAME_MAX = 16
export const WORD_MAX = 60

/** Sem 0/O, 1/I/L: nada que se confunda ao ditar o código. */
export const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
export const CODE_LENGTH = 6

export const LOBBY_POLL_MS = 2000
export const ROOM_TTL_MS = 24 * 60 * 60 * 1000

export const COUNTDOWN_MS = 3000
/** Janela em que um segundo toque é tratado como toque duplo e ignorado. */
export const TAP_GUARD_MS = 400
/** Tempo de leitura antes de a palavra se esconder sozinha. */
export const AUTO_HIDE_MS = 3000
export const URGENT_SECONDS = 10
