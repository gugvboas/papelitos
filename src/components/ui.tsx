import { useEffect, useId, useRef, type ReactNode } from 'react'
import { APP_NAME } from '../../shared/config.ts'

export function Page({ children, footer }: { children: ReactNode; footer?: ReactNode }) {
  return (
    <div className="page">
      <main className="page-body">{children}</main>
      {footer && <footer className="page-footer">{footer}</footer>}
    </div>
  )
}

export const Brand = () => <p className="brand">{APP_NAME}</p>

export const Notice = ({ children, tone = 'info' }: { children: ReactNode; tone?: 'info' | 'error' }) => (
  <p className={`notice ${tone}`} role={tone === 'error' ? 'alert' : 'status'}>{children}</p>
)

export function Dialog({ title, children, onClose, actions }: {
  title: string
  children?: ReactNode
  onClose: () => void
  actions: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const id = useId()
  useEffect(() => { ref.current?.showModal() }, [])
  return (
    <dialog ref={ref} aria-labelledby={id} onCancel={(e) => { e.preventDefault(); onClose() }}>
      <h2 id={id}>{title}</h2>
      {children}
      <div className="stack">{actions}</div>
    </dialog>
  )
}

export function Confirm(p: { title: string; children?: ReactNode; confirm: string; onConfirm: () => void; onClose: () => void; danger?: boolean }) {
  return (
    <Dialog title={p.title} onClose={p.onClose} actions={
      <>
        <button className={`btn ${p.danger ? 'danger' : 'primary'}`} onClick={() => { p.onClose(); p.onConfirm() }}>{p.confirm}</button>
        <button className="btn" onClick={p.onClose}>Cancelar</button>
      </>
    }>{p.children}</Dialog>
  )
}

export function Choice<T extends string | number | boolean>({ legend, value, options, onChange, hideLegend }: {
  legend: string
  value: T
  options: readonly { value: T; label: string }[]
  onChange: (v: T) => void
  hideLegend?: boolean
}) {
  const name = useId()
  return (
    <fieldset className="choice">
      <legend className={hideLegend ? 'sr-only' : ''}>{legend}</legend>
      <div className="choice-options">
        {options.map((o) => (
          <label key={String(o.value)}>
            <input type="radio" name={name} checked={o.value === value} onChange={() => onChange(o.value)} />
            <span>{o.label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  )
}
