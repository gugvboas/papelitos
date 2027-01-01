import { useEffect, useState } from 'react'
import { closeBlockers } from '../../shared/lobby.ts'
import { describeRounds } from '../../shared/rules.ts'
import type { MemberView, RoomSettings, RoomView, TeamIndex } from '../../shared/types.ts'
import { QrCode } from '../components/QrCode.tsx'
import { RulesSummary } from '../components/RulesEditor.tsx'
import { SettingsFields } from '../components/SettingsFields.tsx'
import { Brand, Confirm, Dialog, Notice, Page } from '../components/ui.tsx'
import { api, messageOf } from '../lib/api.ts'
import { navigate } from '../lib/router.ts'
import { closeAndPlay, StorageError, unfinishedGame } from '../lib/startGame.ts'
import { isLending, LendPhone, LendSection } from './LendPhone.tsx'
import { WordsForm } from './WordsForm.tsx'

async function copy(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    // Sem HTTPS não há API de área de transferência.
    const el = document.createElement('textarea')
    el.value = text
    document.body.append(el)
    el.select()
    const ok = document.execCommand('copy')
    el.remove()
    return ok
  }
}

function Invite({ view }: { view: RoomView }) {
  const [note, setNote] = useState('')
  const url = view.inviteUrl
  const share = async () => {
    try {
      await navigator.share({ text: `Entre na sala ${view.code} e mande seus papelitos`, url: url! })
    } catch (e) {
      if ((e as Error).name !== 'AbortError') setNote('Não deu para compartilhar. Use Copiar link.')
    }
  }
  return (
    <section className="invite">
      {url ? <QrCode url={url} /> : <Notice tone="error">Este servidor só atende o próprio computador. Configure PUBLIC_ORIGIN para convidar outros celulares.</Notice>}
      <p className="code" aria-label={`Código da sala: ${[...view.code].join(' ')}`}>{view.code}</p>
      {url && (
        <div className="row">
          <button className="btn" onClick={async () => setNote((await copy(url)) ? 'Link copiado.' : url)}>Copiar link</button>
          {'share' in navigator && <button className="btn" onClick={share}>Compartilhar</button>}
        </div>
      )}
      {note && <Notice>{note}</Notice>}
    </section>
  )
}

export function HostLobby({ view, refresh, warning }: { view: RoomView; refresh: () => Promise<void>; warning: React.ReactNode }) {
  const [screen, setScreen] = useState<'lobby' | 'words' | 'settings' | 'lend'>(() => (isLending(view.code) ? 'lend' : 'lobby'))
  const [removing, setRemoving] = useState<MemberView | null>(null)
  const [closing, setClosing] = useState(false)
  const [ending, setEnding] = useState(false)
  const [error, setError] = useState('')

  const act = async (fn: () => Promise<unknown>) => {
    setError('')
    try {
      await fn()
    } catch (e) {
      setError(messageOf(e))
    }
    await refresh()
  }
  const me = view.members.find((m) => m.id === view.meId)

  if (screen === 'words' && me) {
    return (
      <Page>
        <Brand />
        {warning}
        <WordsForm code={view.code} me={me.id} count={view.wordsPerPerson} ready={me.ready} onSaved={() => void refresh()} />
        <button className="btn" onClick={() => setScreen('lobby')}>Voltar para a sala</button>
      </Page>
    )
  }
  if (screen === 'lend') return <LendPhone view={view} warning={warning} onChanged={() => void refresh()} onDone={() => setScreen('lobby')} />
  if (screen === 'settings') return <Settings view={view} onDone={() => { setScreen('lobby'); void refresh() }} />

  const blockers = closeBlockers(view.members, view.teamNames)
  const ready = view.members.filter((m) => m.ready).length
  return (
    <Page footer={
      <>
        {blockers.length > 0 && <ul className="blockers">{blockers.map((b) => <li key={b}>{b}</li>)}</ul>}
        <button className="btn primary big" disabled={blockers.length > 0} onClick={() => setClosing(true)}>Fechar sala e jogar</button>
      </>
    }>
      <Brand />
      {warning}
      <Invite view={view} />
      {me && (
        <button className={`btn ${me.ready ? '' : 'primary'}`} onClick={() => setScreen('words')}>
          Minhas palavras<small>{me.ready ? 'Enviadas' : 'Faltam as suas'}</small>
        </button>
      )}
      {error && <Notice tone="error">{error}</Notice>}
      <section>
        <div className="section-head">
          <h2>{ready} de {view.members.length} {view.members.length === 1 ? 'pronta' : 'prontas'}</h2>
          <button className="btn small" disabled={view.members.length < 2} onClick={() => act(() => api.shuffleTeams(view.code))}>Sortear equipes</button>
        </div>
        <div className="teams lobby">
          {([0, 1] as TeamIndex[]).map((t) => (
            <div key={t} className={`team-box team-${t}`}>
              <h3>Time {view.teamNames[t]}</h3>
              <ul>
                {view.members.filter((m) => m.team === t).map((m) => (
                  <li key={m.id}>
                    <span className="who"><strong>{m.name}</strong><small>{m.ready ? '✓ Tudo pronto' : 'Escrevendo'}</small></span>
                    <button className="icon-btn" aria-label={`Mover ${m.name} para o time ${view.teamNames[t === 0 ? 1 : 0]}`} onClick={() => act(() => api.move(view.code, m.id, t === 0 ? 1 : 0))}>⇄</button>
                    <button className="icon-btn" aria-label={`Remover ${m.name}`} onClick={() => setRemoving(m)}>×</button>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </section>
      <LendSection view={view} onLend={() => setScreen('lend')} refresh={refresh} />
      <section className="panel">
        <div className="section-head">
          <h2>Regras da partida</h2>
          <button className="btn small" onClick={() => setScreen('settings')}>Ajustar</button>
        </div>
        <Facts view={view} />
      </section>
      <button className="btn link" onClick={() => setEnding(true)}>Encerrar sala</button>

      {removing && (
        <Confirm danger title={`Remover ${removing.name}?`} confirm="Remover" onClose={() => setRemoving(null)} onConfirm={() => void act(() => api.remove(view.code, removing.id))}>
          <p>A inscrição e as palavras dessa pessoa serão descartadas.</p>
        </Confirm>
      )}
      {ending && (
        <Confirm danger title="Encerrar a sala?" confirm="Encerrar" onClose={() => setEnding(false)} onConfirm={() => void act(() => api.end(view.code))}>
          <p>O convite para de funcionar e todas as palavras são apagadas.</p>
        </Confirm>
      )}
      {closing && <CloseDialog view={view} onClose={() => { setClosing(false); void refresh() }} />}
    </Page>
  )
}

const Facts = ({ view }: { view: RoomView }) => (
  <dl className="facts">
    <div><dt>Turno</dt><dd>{view.turnSeconds} segundos</dd></div>
    <div><dt>Palavras por pessoa</dt><dd>{view.wordsPerPerson}</dd></div>
    <div><dt>Rodadas</dt><dd>{describeRounds(view.rules)}</dd></div>
    <div><dt>Pulos</dt><dd><RulesSummary rules={view.rules} /></dd></div>
  </dl>
)

function Settings({ view, onDone }: { view: RoomView; onDone: () => void }) {
  const [draft, setDraft] = useState<RoomSettings>({ turnSeconds: view.turnSeconds, rules: view.rules, teamNames: view.teamNames })
  const [error, setError] = useState('')
  const save = async () => {
    try {
      await api.settings(view.code, draft)
      onDone()
    } catch (e) {
      setError(messageOf(e))
    }
  }
  return (
    <Page footer={
      <>
        {error && <Notice tone="error">{error}</Notice>}
        <button className="btn primary big" onClick={save}>Salvar regras</button>
        <button className="btn link" onClick={onDone}>Cancelar</button>
      </>
    }>
      <h1>Regras da partida</h1>
      <SettingsFields value={draft} onChange={setDraft} />
    </Page>
  )
}

function CloseDialog({ view, onClose }: { view: RoomView; onClose: () => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [replaces, setReplaces] = useState(false)
  useEffect(() => { void unfinishedGame(view.code).then((g) => setReplaces(!!g)) }, [view.code])

  const go = async () => {
    setBusy(true)
    setError('')
    try {
      await closeAndPlay(view.code)
    } catch (e) {
      setError(e instanceof StorageError ? e.message : messageOf(e))
      setBusy(false)
    }
  }
  return (
    <Dialog title="Tudo certo para jogar?" onClose={onClose} actions={
      <>
        <button className="btn primary" onClick={go} disabled={busy}>{busy ? 'Preparando…' : error ? 'Tentar de novo' : 'Fechar sala e jogar'}</button>
        <button className="btn" onClick={onClose} disabled={busy}>Voltar para a sala</button>
      </>
    }>
      {([0, 1] as TeamIndex[]).map((t) => (
        <p key={t}><strong className={`team-name team-${t}`}>Time {view.teamNames[t]}:</strong> {view.members.filter((m) => m.team === t).map((m) => m.name).join(', ')}</p>
      ))}
      <p>{view.members.length * view.wordsPerPerson} papelitos, os mesmos nas {view.rules.length} rodadas.</p>
      <Facts view={view} />
      <p>Depois de fechar, ninguém mais entra nem muda palavras, times ou regras.</p>
      {replaces && <Notice tone="error">Há outra partida inacabada neste aparelho. Ela será substituída.</Notice>}
      {error && <Notice tone="error">{error}</Notice>}
    </Dialog>
  )
}

/** Sala já fechada: retoma a partida local ou recupera o pacote original. */
export function HostClosed({ code }: { code: string }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [replaces, setReplaces] = useState(false)
  useEffect(() => { void unfinishedGame(code).then((g) => setReplaces(!!g)) }, [code])
  const go = async () => {
    setBusy(true)
    setError('')
    try {
      await closeAndPlay(code)
    } catch (e) {
      setError(e instanceof StorageError ? e.message : messageOf(e))
      setBusy(false)
    }
  }
  return (
    <Page>
      <Brand />
      <h1>Sala fechada</h1>
      <p className="lead">Os papelitos estão prontos. A partida acontece neste aparelho.</p>
      {replaces && <Notice tone="error">Há outra partida inacabada neste aparelho. Ela será substituída.</Notice>}
      {error && <Notice tone="error">{error}</Notice>}
      <button className="btn primary big" onClick={go} disabled={busy}>{busy ? 'Abrindo…' : 'Abrir a partida'}</button>
      <button className="btn link" onClick={() => navigate('/')}>Ir para o início</button>
    </Page>
  )
}
