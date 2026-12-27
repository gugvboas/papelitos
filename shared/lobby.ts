import { MIN_PER_TEAM } from './config.ts'
import type { MemberView, TeamIndex } from './types.ts'

/** O que falta para fechar a sala. Usado pela tela e pela validação do servidor. */
export function closeBlockers(
  members: Pick<MemberView, 'name' | 'team' | 'ready'>[],
  teamNames: [string, string],
): string[] {
  const out: string[] = []
  for (const t of [0, 1] as TeamIndex[]) {
    const missing = MIN_PER_TEAM - members.filter((m) => m.team === t).length
    if (missing > 0) {
      out.push(`Time ${teamNames[t]}: ${missing === 1 ? 'falta 1 pessoa' : `faltam ${missing} pessoas`}`)
    }
  }
  const waiting = members.filter((m) => !m.ready).map((m) => m.name)
  if (waiting.length) out.push(`Faltam as palavras de ${new Intl.ListFormat('pt-BR').format(waiting)}`)
  return out
}
