import { useCallback, useEffect, useRef, useState } from 'react'
import { reduce, type Action, type GameState } from '../../shared/engine.ts'
import { cryptoRng } from '../../shared/random.ts'
import { GameLease, OwnershipError } from './gameStore.ts'

export type GameLoad = 'loading' | 'missing' | 'playing' | 'lost' | 'unreadable'

export function useGame() {
  const [load, setLoad] = useState<GameLoad>('loading')
  const [state, setState] = useState<GameState | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const [saveFailed, setSaveFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const current = useRef<GameState | null>(null)
  const lease = useRef<GameLease | null>(null)

  const dispatch = useCallback((action: Action) => {
    const before = current.current
    if (!before) return
    const time = Date.now()
    const { state: after } = reduce(before, action, { now: time, rng: cryptoRng })
    setNow(time)
    if (after === before) return
    current.current = after
    setState(after)
    lease.current!.save(after).then(
      () => setSaveFailed(false),
      (e: unknown) => {
        if (e instanceof OwnershipError) {
          current.current = null
          setLoad('lost')
        } else setSaveFailed(true)
      },
    )
  }, [])

  useEffect(() => {
    let alive = true
    const mine = new GameLease(() => {
      current.current = null
      setLoad('lost')
    })
    lease.current = mine
    mine.claim().then(
      (saved) => {
        if (!alive) return
        if (!saved) return setLoad('missing')
        current.current = saved
        setState(saved)
        // Reconstrói a fase com a carta escondida e processa um prazo já vencido.
        dispatch({ type: 'RELOAD' })
        dispatch({ type: 'TICK' })
        setLoad('playing')
      },
      () => alive && setLoad('unreadable'),
    )
    return () => {
      alive = false
      mine.release()
    }
  }, [attempt, dispatch])

  const ticking = load === 'playing' && (state?.phase === 'turn' || state?.phase === 'countdown')
  useEffect(() => {
    if (!ticking) return
    // O intervalo só redesenha e verifica; o tempo sai sempre do prazo gravado.
    const timer = setInterval(() => {
      dispatch({ type: 'TICK' })
    }, 100)
    return () => clearInterval(timer)
  }, [ticking, dispatch])

  useEffect(() => {
    const onVisibility = () => dispatch({ type: document.hidden ? 'CONCEAL' : 'TICK' })
    const onHide = () => dispatch({ type: 'CONCEAL' })
    document.addEventListener('visibilitychange', onVisibility)
    addEventListener('pagehide', onHide)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      removeEventListener('pagehide', onHide)
    }
  }, [dispatch])

  const retake = () => { setLoad('loading'); setAttempt((n) => n + 1) }
  /** Impede que uma gravação pendente recrie a partida depois de apagada. */
  const detach = () => { current.current = null }
  return { load, state, now, saveFailed, dispatch, retake, detach }
}

/** Mantém a tela acesa quando o navegador permite; sem suporte, o jogo segue igual. */
export function useWakeLock(active: boolean) {
  useEffect(() => {
    if (!active || !('wakeLock' in navigator)) return
    let lock: WakeLockSentinel | null = null
    let alive = true
    const acquire = async () => {
      if (document.hidden) return
      try {
        const got = await navigator.wakeLock.request('screen')
        if (alive) lock = got
        else void got.release()
      } catch { /* recusado, por exemplo com bateria fraca */ }
    }
    void acquire()
    document.addEventListener('visibilitychange', acquire)
    return () => {
      alive = false
      document.removeEventListener('visibilitychange', acquire)
      void lock?.release()
    }
  }, [active])
}

/** O botão Voltar nunca troca de carta: aciona `onBack` e permanece na partida. */
export function useBackGuard(active: boolean, onBack: () => void) {
  const handler = useRef(onBack)
  useEffect(() => { handler.current = onBack })
  useEffect(() => {
    if (!active) return
    if (history.state !== 'partida') history.pushState('partida', '', location.pathname)
    const onPop = () => {
      if (location.pathname !== '/jogo') return
      history.pushState('partida', '', location.pathname)
      handler.current()
    }
    addEventListener('popstate', onPop)
    return () => removeEventListener('popstate', onPop)
  }, [active])
}
