// Partida local em IndexedDB. Uma aba por vez é dona do registro: a última que abriu.
import type { GameState } from '../../shared/engine.ts'
import { randomId } from '../../shared/random.ts'

const DB_NAME = 'passa-a-pista'
const STORE = 'game'
const KEY = 'current'

interface Saved { owner: string | null; state: GameState }

export class OwnershipError extends Error {}

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1)
    req.onupgradeneeded = () => req.result.createObjectStore(STORE)
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
    req.onblocked = () => reject(new Error('blocked'))
  })
}

/** Lê e opcionalmente grava numa única transação; `decide` devolve o novo valor ou undefined. */
async function update(decide: (current: Saved | undefined) => Saved | null | undefined): Promise<void> {
  const db = await open()
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite')
      const store = tx.objectStore(STORE)
      let failure: unknown = null
      const req = store.get(KEY)
      req.onsuccess = () => {
        try {
          const next = decide(req.result as Saved | undefined)
          if (next === null) store.delete(KEY)
          else if (next !== undefined) store.put(next, KEY)
        } catch (e) {
          failure = e
          tx.abort()
        }
      }
      tx.oncomplete = () => resolve()
      tx.onabort = () => reject(failure ?? tx.error)
    })
  } finally {
    db.close()
  }
}

export async function peekGame(): Promise<GameState | null> {
  let state: GameState | null = null
  await update((cur) => {
    state = cur?.state ?? null
    return undefined
  })
  return state
}

/** Grava uma partida nova e confere a leitura antes de prometer que está pronta. */
export async function installGame(state: GameState): Promise<void> {
  await update(() => ({ owner: null, state }))
  const back = await peekGame()
  if (back?.matchId !== state.matchId || back.pkg.cards.length !== state.pkg.cards.length) {
    throw new Error('verification failed')
  }
  // Pede ao navegador para não descartar os dados sob pressão de espaço.
  void navigator.storage?.persist?.().catch(() => false)
}

export const deleteGame = () => update(() => null)

export class GameLease {
  readonly tabId = randomId()
  private channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(DB_NAME)
  private queue: Promise<unknown> = Promise.resolve()

  constructor(onLost: () => void) {
    if (this.channel) {
      this.channel.onmessage = (e: MessageEvent<string>) => {
        if (e.data !== this.tabId) onLost()
      }
    }
  }

  async claim(): Promise<GameState | null> {
    let state: GameState | null = null
    await update((cur) => {
      if (!cur) return undefined
      state = cur.state
      return { owner: this.tabId, state: cur.state }
    })
    this.channel?.postMessage(this.tabId)
    return state
  }

  /** Gravações em ordem. Falha com OwnershipError se outra aba assumiu ou apagou a partida. */
  save(state: GameState): Promise<void> {
    const job = this.queue.then(() =>
      update((cur) => {
        if (cur?.owner !== this.tabId) throw new OwnershipError()
        return { owner: this.tabId, state }
      }),
    )
    this.queue = job.catch(() => undefined)
    return job
  }

  release() {
    this.channel?.close()
    this.channel = null
  }
}
