import { TEAM_NAME_MAX, TURN_SECONDS } from '../../shared/config.ts'
import type { RoomSettings } from '../../shared/types.ts'
import { RulesEditor } from './RulesEditor.tsx'
import { Choice } from './ui.tsx'

const TIMES = TURN_SECONDS.options.map((s) => ({ value: s as number, label: `${s} s` }))

export function SettingsFields({ value, onChange }: { value: RoomSettings; onChange: (s: RoomSettings) => void }) {
  const setTeam = (i: 0 | 1, name: string) => {
    const teamNames: [string, string] = [...value.teamNames]
    teamNames[i] = name
    onChange({ ...value, teamNames })
  }
  return (
    <>
      <Choice legend="Tempo por turno" value={value.turnSeconds} options={TIMES} onChange={(turnSeconds) => onChange({ ...value, turnSeconds })} />
      <RulesEditor rules={value.rules} onChange={(rules) => onChange({ ...value, rules })} />
      <div className="two-cols">
        {([0, 1] as const).map((i) => (
          <label key={i} className={`field team-${i}`}>
            <span>{i === 0 ? 'Primeiro time' : 'Segundo time'}</span>
            <input value={value.teamNames[i]} maxLength={TEAM_NAME_MAX} required onChange={(e) => setTeam(i, e.target.value)} />
          </label>
        ))}
      </div>
    </>
  )
}
