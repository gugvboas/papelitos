# Papelitos

Papelitos em cinco rodadas: uma frase, uma palavra, mímica, som e estátua. Cada pessoa escreve palavras em segredo no próprio celular. Depois, a partida inteira acontece em **um só aparelho**, que passa de mão em mão e não precisa mais de internet.

Para trocar o nome, edite `shared/config.ts`, `index.html` e `public/manifest.webmanifest`.

## Rodar no computador

Requer Node 22.18 ou mais novo. Não precisa instalar banco: sem `DATABASE_URL`, o servidor usa um Postgres embutido em `data/pg`.

```bash
npm ci
npm run dev        # desenvolvimento em http://localhost:5173
npm test           # unidade e API
npm run test:e2e   # build + navegadores separados (na primeira vez: npx playwright install chromium)
```

Para testar a API contra um Postgres de verdade, com conexões simultâneas: `TEST_DATABASE_URL=postgres://… npm test`. **Use um banco só de teste: as tabelas são esvaziadas.**

## Publicar na Vercel

1. Em vercel.com, **Add New → Project** e importe este repositório. Não mude nada: `vercel.json` já define o build.
2. No projeto, **Storage → Create Database → Neon**, plano gratuito, região **São Paulo**. Conecte ao projeto: isso cria a `DATABASE_URL`.
3. Em **Deployments**, faça **Redeploy** do último. A primeira publicação, sem banco, abre a página mas não cria salas.
4. Abra `https://SEU-PROJETO.vercel.app/api/health`. Se aparecer `{"ok":true}`, o banco conectou.

As tabelas são criadas sozinhas. O convite usa sempre o domínio de produção. Cada push na `main` publica de novo.

### Jogar

1. No celular principal, abra o endereço, crie a sala e mostre o QR Code.
2. Alguém sem celular? Qualquer pessoa da sala usa **Adicionar alguém por este celular** e empresta o aparelho.
3. Feche a sala. O pacote local está pronto quando aparecem **dois ✓** na tela *Pronto para jogar*: papelitos gravados e recarga sem internet. Para confirmar, ligue o modo avião e recarregue a página.

### Outro servidor

Qualquer máquina com Node e Postgres serve: `npm ci && npm run build`, depois `npm start` com as variáveis de `.env.example`.

## Como funciona

| Pasta | Papel |
|---|---|
| `shared/engine.ts` | Regras da partida em funções puras: `reduce(estado, ação, { now, rng })` |
| `shared/config.ts` | Constantes, padrões e textos das rodadas |
| `server/` | API Fastify e Postgres, só para a coleta. `vercel.ts` é a entrada da função, `index.ts` a do servidor próprio |
| `src/` | React. `lib/gameStore.ts` guarda a partida no IndexedDB |
| `scripts/build-vercel.ts` | Monta `.vercel/output`: arquivos na CDN e a API em uma função |
| `scripts/build-sw.ts` | Service worker com a lista exata de arquivos do build |

### Escolhas

- **Uma sala, uma fila.** Cada alteração trava a linha da sala no banco. Envio e fechamento simultâneos nunca se misturam.
- **O sorteio vem no pacote.** Equipe inicial e filas são sorteadas no fechamento. Recuperar após queda de rede devolve sempre a mesma partida.
- **Autoria apagada no fechamento.** O pacote não diz quem escreveu, e a relação palavra e pessoa é removida do banco.
- **Toque duplo.** A lógica ignora um segundo toque em menos de 400 ms.
- **Desfazer volta um passo**, o último acerto ou pulo. Se fechou a rodada, o prazo original continua correndo e a carta volta escondida.
- **Carta em aberto vai para o fim da fila** quando o turno acaba, para o outro time não começar pela palavra que acabou de ouvir.
- **Uma aba no comando.** Abrir a partida em outra aba transfere o controle. A anterior para de gravar.

## Privacidade e limites

- Depois do fechamento, o celular principal contém todas as respostas. As telas evitam revelação acidental, mas quem tiver acesso técnico ao armazenamento do aparelho consegue lê-las.
- A partida não pode ser retomada em outro telefone.
- O cronômetro usa o relógio do aparelho para sobreviver a recargas. Mudar a hora do celular no meio do turno altera o tempo.
- Um toque na carta esconde a palavra e outro mostra. Na mímica e na estátua, ela se esconde sozinha depois de 3 segundos. Se ela estava escondida na hora do acerto, a próxima chega escondida, e Acertou e Pular só liberam depois que alguém a vê.
- Quem usa um celular emprestado envia nome e palavras de uma vez. O servidor nunca devolve essas palavras ao aparelho; para corrigir, remova a pessoa e adicione de novo.
- O servidor não registra nomes nem palavras. Encerrar a sala apaga os dados na hora. Salas sem uso por 24 horas deixam de abrir e são apagadas na limpeza diária ou quando alguém cria outra sala. O provedor do banco pode manter um histórico curto para recuperação.
- Cada partida tem as rodadas que existiam quando a sala foi criada: as de quatro, anteriores à Estátua, terminam na quarta.
- O navegador pode descartar dados locais se o aparelho ficar sem espaço ou em aba anônima.

## O que foi verificado

**Em navegador (Chromium automatizado):** 63 testes de unidade e API e 16 de ponta a ponta. Os de ponta a ponta rodaram com a mesma função empacotada para a Vercel, em um emulador local simples, e Postgres 16. Incluem quatro navegadores isolados, leitura do QR Code, convidados desconectados, cinco rodadas com 60 acertos sem rede, recarga offline no meio do turno, perda de resposta ao fechar, abas duplicadas e layout em 320 × 568, 390 × 844 e texto a 150%.

**No site publicado (versão de quatro rodadas, antes da Estátua):** partida completa, queda de rede ao fechar, organizador que não joga e entrada por celular emprestado.

**Ainda não verificado:** celulares físicos, Safari/iOS, Firefox, vibração e tela sempre acesa em aparelho real.
