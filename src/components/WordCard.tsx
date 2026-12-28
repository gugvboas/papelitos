import { useEffect, useRef } from 'react'
import { AUTO_HIDE_MS, ROUNDS } from '../../shared/config.ts'
import type { GameState } from '../../shared/engine.ts'
import { FitText } from './FitText.tsx'

/** A carta inteira é o botão: um toque esconde, outro mostra. Escondida, a palavra nem existe na página. */
export function WordCard({ s, id, text, onToggle }: { s: GameState; id: string; text: string; onToggle: () => void }) {
  const isNew = s.concealed && s.cover === 'new'
  const visible = !s.concealed && !s.cover
  const autoHide = visible && !!ROUNDS[s.round]!.autoHide
  // Muda a cada palavra mostrada, inclusive a mesma que volta depois de desfazer.
  const showing = `${id}:${s.hits.length}:${s.skips.length}`
  const toggle = useRef(onToggle)
  useEffect(() => { toggle.current = onToggle })
  useEffect(() => {
    if (!autoHide) return
    const timer = setTimeout(() => toggle.current(), AUTO_HIDE_MS)
    return () => clearTimeout(timer)
  }, [autoHide, showing])
  return (
    <button className={`card ${visible ? '' : isNew ? 'new' : 'concealed'}`} onClick={onToggle}>
      {visible ? (
        <span key={showing} className="card-face" data-testid="card"><FitText text={text} /></span>
      ) : (
        <span key={`${isNew}${s.pending.length}${s.skips.length}`} className="card-face">
          {isNew && <><strong>{s.lastEvent?.kind === 'skip' ? 'Pulou!' : '✓ Acertou!'}</strong><span>Nova palavra</span></>}
          {!isNew && (s.concealed ? 'Carta escondida. O tempo continua correndo.' : 'Palavra escondida')}
        </span>
      )}
      <span key={`aviso-${autoHide && showing}`} className={`card-grip ${autoHide ? 'timed' : ''}`} style={autoHide ? { animationDuration: `${AUTO_HIDE_MS}ms` } : undefined}>
        {autoHide ? 'Vai se esconder sozinha' : `Toque para ${visible ? 'esconder' : 'ver'}`}
      </span>
    </button>
  )
}
