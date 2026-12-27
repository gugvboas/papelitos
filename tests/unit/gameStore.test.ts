import 'fake-indexeddb/auto'
import { beforeEach, expect, it, vi } from 'vitest'
import { createGame } from '../../shared/engine.ts'
import { deleteGame, GameLease, installGame, OwnershipError, peekGame } from '../../src/lib/gameStore.ts'
import { makePackage } from './helpers.ts'

const game = createGame(makePackage())
beforeEach(() => installGame(game))

it('a última aba que abre assume e a anterior não grava mais', async () => {
  const lost = vi.fn()
  const a = new GameLease(lost)
  expect((await a.claim())?.matchId).toBe(game.matchId)
  await a.save({ ...game, turnId: 2 })
  const b = new GameLease(() => undefined)
  expect((await b.claim())?.turnId).toBe(2)
  await expect(a.save({ ...game, turnId: 99 })).rejects.toBeInstanceOf(OwnershipError)
  expect((await peekGame())?.turnId).toBe(2)
  await vi.waitFor(() => expect(lost).toHaveBeenCalled())
  a.release()
  b.release()
})

it('gravação atrasada não ressuscita uma partida apagada', async () => {
  const a = new GameLease(() => undefined)
  await a.claim()
  await deleteGame()
  await expect(a.save(game)).rejects.toBeInstanceOf(OwnershipError)
  expect(await peekGame()).toBeNull()
  a.release()
})
