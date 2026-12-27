import { useEffect, useState, type FormEvent } from 'react'
import { checkWords, type WordProblem } from '../../shared/text.ts'
import { Notice } from '../components/ui.tsx'
import { focusProblem, WordFields } from '../components/WordFields.tsx'
import { api, messageOf, RequestError } from '../lib/api.ts'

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

  useEffect(() => { if (words && !sent) writeDraft(code, me, words) }, [code, me, words, sent])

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
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (busy) return
    const found = checkWords(words!)
    if (found.some(Boolean)) {
      setProblems(found)
      focusProblem(e.currentTarget, found)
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
      <WordFields words={words} problems={problems} onChange={(w) => { setWords(w); setProblems([]) }} />
      {error && <Notice tone="error">{error}</Notice>}
      <button className="btn primary big" disabled={busy}>
        {busy ? 'Enviando…' : ready ? 'Salvar alterações' : 'Enviar palavras'}
      </button>
      {ready && <button type="button" className="btn link" onClick={cancel}>Descartar alterações</button>}
    </form>
  )
}
