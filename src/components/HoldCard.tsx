import { useEffect, useState } from 'react'
import { FitText } from './FitText.tsx'

/**
 * Carta que só mostra a palavra enquanto alguém a segura. Solta, a palavra nem existe na página.
 * O elemento é o mesmo de uma carta para outra: quem continua segurando já vê a próxima.
 */
export function HoldCard({ text, concealed, onReveal }: { text: string; concealed: boolean; onReveal: () => void }) {
  const [held, setHeld] = useState(false)
  const hide = () => setHeld(false)
  const show = () => {
    if (concealed) onReveal()
    setHeld(true)
  }
  useEffect(() => {
    window.addEventListener('blur', hide)
    document.addEventListener('visibilitychange', hide)
    return () => {
      window.removeEventListener('blur', hide)
      document.removeEventListener('visibilitychange', hide)
    }
  }, [])
  const open = held && !concealed
  return (
    <div
      className={`card ${open ? 'open' : ''}`} data-testid="card" role="button" tabIndex={0} aria-pressed={open}
      onPointerDown={(e) => {
        if (e.button !== 0) return
        // Com a captura, escorregar o dedo para fora da carta não a deixa aberta.
        e.currentTarget.setPointerCapture(e.pointerId)
        show()
      }}
      onPointerUp={hide} onPointerCancel={hide} onLostPointerCapture={hide}
      onKeyDown={(e) => {
        if (e.key !== ' ' && e.key !== 'Enter') return
        e.preventDefault()
        if (!e.repeat) show()
      }}
      onKeyUp={hide} onBlur={hide} onContextMenu={(e) => e.preventDefault()}
    >
      <div className="card-face">
        {open ? <FitText key={text} text={text} /> : <p>{concealed ? 'Carta escondida. O tempo continua correndo.' : 'Palavra escondida'}</p>}
      </div>
      <p className="card-grip">{open ? 'Solte para esconder' : 'Segure para ver'}</p>
    </div>
  )
}
