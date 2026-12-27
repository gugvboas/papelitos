import { useRef } from 'react'
import { WORD_MAX } from '../../shared/config.ts'
import type { WordProblem } from '../../shared/text.ts'

const PROBLEMS: Record<WordProblem, string> = {
  empty: 'Preencha este papelito.',
  too_long: `Use até ${WORD_MAX} caracteres.`,
  duplicate: 'Você já escreveu essa.',
}

/** Um campo por papelito. Enter pula para o próximo; no último, envia. */
export function WordFields({ words, problems, onChange }: {
  words: string[]
  problems: (WordProblem | null)[]
  onChange: (words: string[]) => void
}) {
  const inputs = useRef<(HTMLInputElement | null)[]>([])
  return words.map((w, i) => (
    <label key={i} className="slip-field">
      <span>Palavra {i + 1}</span>
      <input
        ref={(el) => { inputs.current[i] = el }}
        value={w} maxLength={WORD_MAX} enterKeyHint={i < words.length - 1 ? 'next' : 'send'} autoComplete="off"
        aria-invalid={!!problems[i]} aria-describedby={problems[i] ? `problema-${i}` : undefined}
        onChange={(e) => onChange(words.map((x, j) => (j === i ? e.target.value : x)))}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.nativeEvent.isComposing && i < words.length - 1) {
            e.preventDefault()
            inputs.current[i + 1]?.focus()
          }
        }}
      />
      {problems[i] && <em id={`problema-${i}`}>{PROBLEMS[problems[i]!]}</em>}
    </label>
  ))
}

/** Leva o cursor ao primeiro papelito com problema. */
export const focusProblem = (form: HTMLFormElement, problems: (WordProblem | null)[]) =>
  form.querySelectorAll<HTMLInputElement>('.slip-field input')[problems.findIndex(Boolean)]?.focus()
