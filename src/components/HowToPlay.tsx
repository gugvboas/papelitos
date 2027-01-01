import { BASE_ROUND_COUNT, MIN_PER_TEAM, ROUNDS } from '../../shared/config.ts'

export function HowToPlay() {
  return (
    <section className="howto">
      <h2>Como se joga</h2>
      <ol className="steps">
        <li>Formem dois times, com pelo menos {MIN_PER_TEAM} pessoas em cada um.</li>
        <li>Cada pessoa escreve seus papelitos em segredo, no próprio celular ou em um emprestado.</li>
        <li>Na sua vez, pegue o celular, veja a palavra sem mostrar a ninguém e faça seu time adivinhar o máximo que der antes de o tempo acabar. Se for largar o celular, toque na carta para esconder a palavra.</li>
        <li>Cada acerto vale 1 ponto. Os times se revezam até acabarem os papelitos.</li>
        <li>Depois, as mesmas palavras voltam na rodada seguinte, com outra regra. Quem somar mais pontos no total vence.</li>
      </ol>
      <h2>As quatro rodadas, e uma opcional</h2>
      <ol className="rounds">
        {ROUNDS.map((r, i) => (
          <li key={r.name} className="panel">
            <h3>{i + 1}. {r.name}{i >= BASE_ROUND_COUNT && ' (opcional)'}</h3>
            <p className="rule can"><strong>Pode</strong>{r.can}</p>
            <p className="rule cannot"><strong>Não vale</strong>{r.cannot}</p>
          </li>
        ))}
      </ol>
      <p className="muted">Quem cria a sala escolhe o tempo do turno, se dá para pular palavras e se a Estátua entra.</p>
    </section>
  )
}
