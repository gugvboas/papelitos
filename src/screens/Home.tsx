import { useEffect, useState, type FormEvent } from 'react'
import { APP_NAME, APP_TAGLINE, CODE_LENGTH } from '../../shared/config.ts'
import type { GameState } from '../../shared/engine.ts'
import { isValidCode, normalizeCode } from '../../shared/text.ts'
import { HowToPlay } from '../components/HowToPlay.tsx'
import { Confirm, Notice, Page } from '../components/ui.tsx'
import { navigate } from '../lib/router.ts'
import { unfinishedGame } from '../lib/startGame.ts'

export function Home() {
  const [saved, setSaved] = useState<GameState | null>(null)
  const [code, setCode] = useState('')
  const [error, setError] = useState('')
  const [confirming, setConfirming] = useState(false)
  useEffect(() => { void unfinishedGame().then(setSaved) }, [])

  const enter = (e: FormEvent) => {
    e.preventDefault()
    if (isValidCode(code)) navigate(`/sala/${code}`)
    else setError(`O código tem ${CODE_LENGTH} letras e números. Confira com o anfitrião.`)
  }
  return (
    <Page>
      <header className="hero">
        <div className="slips" aria-hidden="true"><i /><i /><i /></div>
        <h1>{APP_NAME}</h1>
        <p>{APP_TAGLINE}</p>
      </header>
      <div className="stack">
        {saved && (
          <button className="btn primary big" onClick={() => navigate('/jogo')}>
            Continuar partida
            <small>Rodada {saved.round + 1} de {saved.pkg.rules.length} · {saved.pkg.teams[0].name} x {saved.pkg.teams[1].name}</small>
          </button>
        )}
        <button className={`btn big ${saved ? '' : 'primary'}`} onClick={() => (saved ? setConfirming(true) : navigate('/criar'))}>Criar sala</button>
      </div>
      <form className="panel" onSubmit={enter} noValidate>
        <label className="field">
          <span>Recebeu um código?</span>
          <input
            className="code-input" value={code} placeholder="ABC234" autoComplete="off" autoCapitalize="characters" spellCheck={false}
            onChange={(e) => { setCode(normalizeCode(e.target.value).slice(0, CODE_LENGTH)); setError('') }}
          />
        </label>
        {error && <Notice tone="error">{error}</Notice>}
        <button className="btn">Entrar com código</button>
      </form>
      <HowToPlay />
      {confirming && (
        <Confirm title="Criar outra sala?" confirm="Criar sala" onConfirm={() => navigate('/criar')} onClose={() => setConfirming(false)}>
          <p>A partida em andamento continua salva até você fechar a nova sala. Nesse momento ela é substituída.</p>
        </Confirm>
      )}
    </Page>
  )
}
