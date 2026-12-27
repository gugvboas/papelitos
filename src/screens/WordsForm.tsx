import { useEffect, useRef, useState, type FormEvent } from 'react'
import { WORD_MAX } from '../../shared/config.ts'
import { checkWords, type WordProblem } from '../../shared/text.ts'
import { Notice } from '../components/ui.tsx'
import { api, messageOf, RequestError } from '../lib/api.ts'

const PROBLEMS: Record<WordProblem, string> = {
  empty: 'Preencha este papelito.',
  too_long: `Use até ${WORD_MAX} caracteres.`,
  duplicate: 'Você já escreveu essa.',
}

// O rascunho vive só na sessão desta aba e some quando o servidor confirma o envio.
const draftKey = (code: string, me: string) => `rascunho:${code}:${me}`
export function readDraft(code: string, me: string): string[] | null {
  try {
    return JSON.parse(sessionStorage.getItem(draftKey(code, me)) ?? 'null')
  } catch {
    return null
  }
}
function writeDraft(code: string, me: string, words: string[] | null) {
  try {
    if (words) sessionStorage.setItem(draftKey(code, me), JSON.stringify(words))
    else sessionStorage.removeItem(draftKey(code, me))
  } catch { /* sem armazenamento de sessão: o rascunho fica só na tela */ }
}

export function WordsForm({ code, me, count, ready, onSaved }: {
  code: string
  me: string
  count: number
  ready: boolean
  onSaved: () => void
}) {
  const blank = () => Array.from({ length: count }, () => '')
  const [words, setWords] = useState<string[] | null>(() => (ready ? null : readDraft(code, me) ?? blank()))
  const [sent, setSent] = useState(ready)
  const [problems, setProblems] = useState<(WordProblem | null)[]>([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const inputs = useRef<(HTMLInputElement | null)[]>([])

  useEffect(() => { if (words && !sent) writeDraft(code, me, words) }, [code, me, words, sent])

  const change = (i: number, v: string) => {
    setWords(words!.map((w, j) => (j === i ? v : w)))
    setProblems([])
  }
  const edit = async () => {
    setError('')
    setBusy(true)
    try {
      setWords(readDraft(code, me) ?? (await api.words(code)))
      setSent(false)
    } catch (e) {
      setError(messageOf(e))
    }
    setBusy(false)
  }
  const cancel = () => {
    writeDraft(code, me, null)
    setWords(null)
    setSent(true)
    setError('')
    setProblems([])
  }
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (busy) return
    const found = checkWords(words!)
    if (found.some(Boolean)) {
      setProblems(found)
      inputs.current[found.findIndex(Boolean)]?.focus()
      return
    }
    setBusy(true)
    setError('')
    try {
      await api.saveWords(code, words!)
      writeDraft(code, me, null)
      setSent(true)
      setWords(null)
      onSaved()
    } catch (err) {
      setError(messageOf(err))
      if (err instanceof RequestError && err.code === 'room_closed') onSaved()
    }
    setBusy(false)
  }

  if (sent || !words) {
    return (
      <section className="panel center">
        <div className="seal" aria-hidden="true">✓</div>
        <h2>Palavras enviadas</h2>
        <p>Já estão guardadas em segredo. Se quiser, pode fechar esta página.</p>
        {error && <Notice tone="error">{error}</Notice>}
        <button className="btn" onClick={edit} disabled={busy}>Editar minhas palavras</button>
      </section>
    )
  }
  return (
    <form className="words" onSubmit={submit} noValidate autoComplete="off">
      <h2>Seus papelitos</h2>
      <p>Escolha coisas que o grupo conheça e consiga representar com um som.</p>
      {ready && <Notice>Você está editando. Só vale a última versão confirmada.</Notice>}
      {words.map((w, i) => (
        <label key={i} className="slip-field">
          <span>Palavra {i + 1}</span>
          <input
            ref={(el) => { inputs.current[i] = el }}
            value={w} maxLength={WORD_MAX} enterKeyHint={i < count - 1 ? 'next' : 'send'} autoComplete="off"
            aria-invalid={!!problems[i]} aria-describedby={problems[i] ? `problema-${i}` : undefined}
            onChange={(e) => change(i, e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing && i < count - 1) {
                e.preventDefault()
                inputs.current[i + 1]?.focus()
              }
            }}
          />
          {problems[i] && <em id={`problema-${i}`}>{PROBLEMS[problems[i]!]}</em>}
        </label>
      ))}
      {error && <Notice tone="error">{error}</Notice>}
      <button className="btn primary big" disabled={busy}>
        {busy ? 'Enviando…' : ready ? 'Salvar alterações' : 'Enviar palavras'}
      </button>
      {ready && <button type="button" className="btn link" onClick={cancel}>Descartar alterações</button>}
    </form>
  )
}
