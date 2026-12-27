import { useRef, useState, type FormEvent } from 'react'
import { DEFAULT_SKIP_RULE, DEFAULT_TEAM_NAMES, NAME_MAX, TURN_SECONDS, WORDS_PER_PERSON } from '../../shared/config.ts'
import { randomId } from '../../shared/random.ts'
import { uniformRules } from '../../shared/rules.ts'
import type { RoomSettings } from '../../shared/types.ts'
import { SettingsFields } from '../components/SettingsFields.tsx'
import { Brand, Choice, Notice, Page } from '../components/ui.tsx'
import { api, messageOf } from '../lib/api.ts'
import { navigate } from '../lib/router.ts'

const COUNTS = Array.from({ length: WORDS_PER_PERSON.max - WORDS_PER_PERSON.min + 1 }, (_, i) => {
  const value = WORDS_PER_PERSON.min + i
  return { value, label: String(value) }
})

export function CreateRoom() {
  const [hostName, setHostName] = useState('')
  const [hostPlays, setHostPlays] = useState(true)
  const [wordsPerPerson, setWords] = useState<number>(WORDS_PER_PERSON.default)
  const [settings, setSettings] = useState<RoomSettings>({
    turnSeconds: TURN_SECONDS.default, rules: uniformRules(DEFAULT_SKIP_RULE), teamNames: DEFAULT_TEAM_NAMES,
  })
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  // Reenviar depois de uma falha de rede não cria uma segunda sala.
  const requestId = useRef(randomId())

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const { code } = await api.create({ requestId: requestId.current, hostName, hostPlays, wordsPerPerson, ...settings })
      navigate(`/sala/${code}`, true)
    } catch (err) {
      setError(messageOf(err))
      setBusy(false)
    }
  }
  return (
    <form onSubmit={submit}>
      <Page footer={
        <>
          {error && <Notice tone="error">{error}</Notice>}
          <button className="btn primary big" disabled={busy}>{busy ? 'Criando…' : 'Criar sala'}</button>
        </>
      }>
        <Brand />
        <h1>Criar sala</h1>
        <label className="field">
          <span>Seu nome</span>
          <input value={hostName} maxLength={NAME_MAX} required autoComplete="nickname" onChange={(e) => setHostName(e.target.value)} />
        </label>
        <Choice legend="Você vai" value={hostPlays} onChange={setHostPlays} options={[{ value: true, label: 'Jogar também' }, { value: false, label: 'Só organizar' }]} />
        <Choice legend="Palavras por pessoa" value={wordsPerPerson} onChange={setWords} options={COUNTS} />
        <SettingsFields value={settings} onChange={setSettings} />
        <button type="button" className="btn link" onClick={() => navigate('/')}>Voltar</button>
      </Page>
    </form>
  )
}
