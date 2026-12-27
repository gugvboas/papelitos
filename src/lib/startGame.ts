import { createGame, type GameState } from '../../shared/engine.ts'
import { api } from './api.ts'
import { installGame, peekGame } from './gameStore.ts'
import { navigate } from './router.ts'

export class StorageError extends Error {}

/** Há outra partida inacabada neste aparelho que seria substituída? */
export async function unfinishedGame(exceptRoom?: string): Promise<GameState | null> {
  const game = await peekGame().catch(() => null)
  return game && game.phase !== 'final' && game.pkg.roomCode !== exceptRoom ? game : null
}

/** Fecha a sala (ou recupera o pacote já fechado), grava no aparelho e abre a partida. */
export async function closeAndPlay(code: string) {
  const pkg = await api.close(code)
  try {
    // Uma partida local da mesma sala é sempre mais recente que o pacote inicial.
    const local = await peekGame()
    if (local?.pkg.gameId !== pkg.gameId) await installGame(createGame(pkg))
  } catch {
    throw new StorageError(
      'A sala está fechada e a salvo no servidor, mas este navegador não deixou guardar a partida. ' +
      'Saia da aba anônima ou libere espaço no aparelho e tente de novo.',
    )
  }
  navigate('/jogo', true)
}
