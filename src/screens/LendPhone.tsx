import { useEffect, useState, type FormEvent } from 'react'
import { NAME_MAX } from '../../shared/config.ts'
import { checkWords, type WordProblem } from '../../shared/text.ts'
import type { AddGuestInput, MemberView, RoomView } from '../../shared/types.ts'
import { Brand, Confirm, Notice, Page } from '../components/ui.tsx'
import { focusProblem, WordFields } from '../components/WordFields.tsx'
import { api, messageOf, RequestError } from '../lib/api.ts'

// O rascunho guarda também o identificador do pedido: reenviar após recarregar não inscreve duas vezes.
const key = (code: string) => `emprestado:${code}`
function read(code: string): AddGuestInput | null {
  try {
    return JSON.parse(sessionStorage.getItem(key(code)) ?? 'null')
  } catch {
    return null
  }
}
function write(code: string, draft: AddGuestInput | null) {
  try {
    if (draft) sessionStorage.setItem(key(code), JSON.stringify(draft))
    else sessionStorage.removeItem(key(code))
  } catch { /* sem armazenamento de sessão: o rascunho fica só na tela */ }
}
/** Alguém estava escrevendo neste aparelho quando a página recarregou? */
export const isLending = (code: string) => read(code) !== null

const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('')

/** Inscrição completa de quem pegou o celular emprestado. As palavras nunca voltam para este aparelho. */
export function LendPhone({ view, warning, onChanged, onDone }: {
  view: RoomView
  warning: React.ReactNode
  onChanged: () => void
  onDone: () => void
}) {
  const { code } = view
  const blank = (): AddGuestInput => ({ requestId: newId(), name: '', words: Array.from({ length: view.wordsPerPerson }, () => '') })
  const [draft, setDraft] = useState(() => read(code) ?? blank())
  const [sent, setSent] = useState(false)
  const [problems, setProblems] = useState<(WordProblem | null)[]>([])
  const [error, setError] = useState('')
  const [suggestion, setSuggestion] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => { write(code, sent ? null : draft) }, [code, draft, sent])

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (busy) return
    const found = checkWords(draft.words)
    if (found.some(Boolean)) {
      setProblems(found)
      focusProblem(e.currentTarget, found)
      return
    }
    setBusy(true)
    setError('')
    setSuggestion('')
    try {
      await api.addGuest(code, draft)
      write(code, null)
      setSent(true)
      setDraft({ ...draft, words: [] })
      onChanged()
    } catch (err) {
      setError(messageOf(err))
      if (err instanceof RequestError && typeof err.extra.suggestion === 'string') setSuggestion(err.extra.suggestion)
      if (err instanceof RequestError && !err.isNetwork) onChanged()
    }
    setBusy(false)
  }
  const leave = () => {
    write(code, null)
    onDone()
  }

  if (sent) {
    return (
      <Page>
        <Brand />
        <section className="panel center">
          <div className="seal" aria-hidden="true">✓</div>
          <h1>Tudo certo, {draft.name.trim()}!</h1>
          <p>Seus papelitos estão guardados em segredo. Nem o dono deste celular consegue ver.</p>
          <p className="lead">Pode devolver o celular.</p>
        </section>
        <button className="btn primary big" onClick={onDone}>Celular devolvido</button>
        <button className="btn" onClick={() => { setDraft(blank()); setSent(false) }}>Adicionar mais alguém</button>
      </Page>
    )
  }
  return (
    <Page>
      <Brand />
      <p className="room-tag">Sala <strong>{code}</strong> · celular emprestado</p>
      {warning}
      <form className="words" onSubmit={submit} noValidate autoComplete="off">
        <h1>Sua vez de escrever</h1>
        <label className="field">
          <span>Seu apelido</span>
          <input value={draft.name} maxLength={NAME_MAX} autoFocus autoComplete="off" onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
        </label>
        <p>Escolha coisas que o grupo conheça e consiga representar com um som.</p>
        <WordFields words={draft.words} problems={problems} onChange={(words) => { setDraft({ ...draft, words }); setProblems([]) }} />
        {error && <Notice tone="error">{error}</Notice>}
        {suggestion && <button type="button" className="btn" onClick={() => { setDraft({ ...draft, name: suggestion }); setSuggestion(''); setError('') }}>Usar “{suggestion}”</button>}
        <p className="muted">Confira antes de enviar: depois, ninguém consegue ver nem editar.</p>
        <button className="btn primary big" disabled={busy}>{busy ? 'Enviando…' : 'Enviar e devolver o celular'}</button>
        <button type="button" className="btn link" disabled={busy} onClick={leave}>Cancelar</button>
      </form>
    </Page>
  )
}

/** Convite para emprestar o aparelho e, para quem não é anfitrião, a lista de quem entrou por ele. */
export function LendSection({ view, onLend, refresh }: { view: RoomView; onLend: () => void; refresh: () => Promise<void> }) {
  const [removing, setRemoving] = useState<MemberView | null>(null)
  const [error, setError] = useState('')
  const mine = view.members.filter((m) => m.addedByMe)
  const remove = async (id: string) => {
    setError('')
    try {
      await api.remove(view.code, id)
    } catch (e) {
      setError(messageOf(e))
    }
    await refresh()
  }
  return (
    <section className="panel lend">
      <h2>Alguém está sem celular?</h2>
      <p>Empreste o seu: a pessoa escreve os papelitos dela aqui, sem ver os seus.</p>
      {mine.length > 0 && (
        <ul>
          {mine.map((m) => (
            <li key={m.id}>
              <span><strong>{m.name}</strong> entrou por este celular</span>
              <button className="icon-btn" aria-label={`Remover ${m.name}`} onClick={() => setRemoving(m)}>×</button>
            </li>
          ))}
        </ul>
      )}
      {error && <Notice tone="error">{error}</Notice>}
      <button className="btn" onClick={onLend}>Adicionar alguém por este celular</button>
      {removing && (
        <Confirm danger title={`Remover ${removing.name}?`} confirm="Remover" onClose={() => setRemoving(null)} onConfirm={() => void remove(removing.id)}>
          <p>As palavras dessa pessoa serão descartadas. Para corrigir algo, remova e adicione de novo.</p>
        </Confirm>
      )}
    </section>
  )
}
