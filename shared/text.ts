import { CODE_ALPHABET, CODE_LENGTH, NAME_MAX, TEAM_NAME_MAX, WORD_MAX } from './config.ts'

/** Grafia que vai para a tela: sem espaços nas bordas nem espaços duplicados. */
export const cleanText = (s: string) => s.normalize('NFC').replace(/\s+/gu, ' ').trim()

/** Chave de comparação: ignora caixa e espaços, preserva acentos. */
export const textKey = (s: string) => cleanText(s).toLocaleLowerCase('pt-BR')

/** Conta caracteres visíveis no nível de code points, não unidades UTF-16. */
export const textLength = (s: string) => [...s].length

export type WordProblem = 'empty' | 'too_long' | 'duplicate'

export function checkWords(words: string[]): (WordProblem | null)[] {
  const seen = new Set<string>()
  return words.map((raw) => {
    const word = cleanText(raw)
    if (!word) return 'empty'
    if (textLength(word) > WORD_MAX) return 'too_long'
    const key = textKey(word)
    if (seen.has(key)) return 'duplicate'
    seen.add(key)
    return null
  })
}

const validLength = (s: string, max: number) => s.length > 0 && textLength(s) <= max
export const isValidName = (s: string) => validLength(cleanText(s), NAME_MAX)
export const isValidTeamName = (s: string) => validLength(cleanText(s), TEAM_NAME_MAX)

export const normalizeCode = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '')
export const isValidCode = (s: string) =>
  s.length === CODE_LENGTH && [...s].every((c) => CODE_ALPHABET.includes(c))
