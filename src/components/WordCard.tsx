import type { GameState } from '../../shared/engine.ts'
import { FitText } from './FitText.tsx'

/** A carta inteira é o botão: um toque esconde, outro mostra. Escondida, a palavra nem existe na página. */
export function WordCard({ s, id, text, onToggle }: { s: GameState; id: string; text: string; onToggle: () => void }) {
  const isNew = s.concealed && s.cover === 'new'
  const visible = !s.concealed && !s.cover
  return (
    <button className={`card ${visible ? '' : isNew ? 'new' : 'concealed'}`} onClick={onToggle}>
      {visible ? (
        <span key={id + s.hits.length + s.skips.length} className="card-face" data-testid="card"><FitText text={text} /></span>
      ) : (
        <span key={`${isNew}${s.pending.length}${s.skips.length}`} className="card-face">
          {isNew && <><strong>{s.lastEvent?.kind === 'skip' ? 'Pulou!' : '✓ Acertou!'}</strong><span>Nova palavra</span></>}
          {!isNew && (s.concealed ? 'Carta escondida. O tempo continua correndo.' : 'Palavra escondida')}
        </span>
      )}
      <span className="card-grip">Toque para {visible ? 'esconder' : 'ver'}</span>
    </button>
  )
}
