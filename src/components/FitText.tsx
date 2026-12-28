import { useLayoutEffect, useRef } from 'react'

const MAX_REM = 3.6
const MIN_REM = 1.15

/** Maior corpo que cabe na caixa. Palavras longas só quebram no meio quando nem o menor corpo resolve. */
export function FitText({ text }: { text: string }) {
  const ref = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    const el = ref.current!
    const box = el.parentElement!
    const fit = () => {
      const pad = getComputedStyle(box)
      const width = box.clientWidth - parseFloat(pad.paddingLeft) - parseFloat(pad.paddingRight)
      const height = box.clientHeight - parseFloat(pad.paddingTop) - parseFloat(pad.paddingBottom)
      el.style.overflowWrap = 'normal'
      let size = MAX_REM
      for (;; size -= 0.15) {
        el.style.fontSize = `${size}rem`
        if (el.scrollWidth <= Math.ceil(width) && el.scrollHeight <= Math.ceil(height)) return
        if (size <= MIN_REM) break
      }
      el.style.overflowWrap = 'anywhere'
    }
    fit()
    const observer = new ResizeObserver(fit)
    observer.observe(box)
    void document.fonts.ready.then(fit)
    return () => observer.disconnect()
  }, [text])
  return <span ref={ref} className="card-word">{text}</span>
}
