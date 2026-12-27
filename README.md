# Passa a Pista

Papelitos em quatro rodadas. Cada pessoa escreve palavras em segredo no próprio celular. Depois, a partida inteira acontece em **um só aparelho**, que passa de mão em mão e não precisa mais de internet.

"Passa a Pista" é nome provisório: troque em `shared/config.ts`, `index.html` e `public/manifest.webmanifest`.

## Rodar

Requer Node 22.18 ou mais novo. Não há banco para instalar: o SQLite vem no Node e o arquivo é criado sozinho.

```bash
npm ci
npm run dev        # desenvolvimento em http://localhost:5173
npm run build      # confere tipos, gera dist/ e o service worker
npm start          # produção na porta 3000, servindo interface e API
npm test           # unidade e API
npm run test:e2e   # build + navegadores separados (na primeira vez: npx playwright install chromium)
```

Configuração em `.env.example`. Nenhuma variável é segredo. Para usar o arquivo: `node --env-file=.env server/index.ts`.

## Jogar com celulares de verdade

O caminho mais rápido, sem custo, é um túnel HTTPS até o seu computador. Ele só precisa ficar ligado até **Pronto para jogar**.

1. `npm ci && npm run build`
2. Em um terminal: `cloudflared tunnel --url http://localhost:3000`. Copie a URL `https://….trycloudflare.com`.
3. Em outro: `PUBLIC_ORIGIN=https://….trycloudflare.com TRUST_PROXY=loopback npm start`
4. No celular principal, abra essa URL (não o `localhost`), crie a sala e mostre o QR Code.
5. Feche a sala. O pacote local está pronto quando aparecem **dois ✓** na tela *Pronto para jogar*: papelitos gravados e recarga sem internet. Para confirmar, ligue o modo avião e recarregue a página.

Na mesma rede Wi-Fi também dá para abrir `http://IP-DO-COMPUTADOR:3000`. A partida funciona, mas sem HTTPS o navegador não permite recarregar offline nem manter a tela acesa, e o app avisa isso.

### Publicar

Qualquer hospedagem que rode um contêiner com **volume persistente** serve. O `Dockerfile` guarda o banco em `/data`.

```bash
docker build -t passa-a-pista .
docker run -p 3000:3000 -v pista:/data -e PUBLIC_ORIGIN=https://seu-dominio passa-a-pista
```

- `PUBLIC_ORIGIN` precisa ser a URL HTTPS final: entra no convite e liga o cookie `Secure`.
- `TRUST_PROXY=true` só se o servidor for alcançável apenas pelo proxy da hospedagem. Sem isso, o limite de tentativas vale para todos juntos.
- Use **uma instância**: o limite de tentativas fica em memória e o SQLite em um arquivo.
- Plataformas serverless ou com disco efêmero (como a Vercel) perderiam as salas. Exigiriam trocar `server/db.ts` por um banco externo.

## Como funciona

| Pasta | Papel |
|---|---|
| `shared/engine.ts` | Regras da partida em funções puras: `reduce(estado, ação, { now, rng })` |
| `shared/config.ts` | Constantes, padrões e textos das rodadas |
| `server/` | API Fastify e SQLite, só para a coleta |
| `src/` | React. `lib/gameStore.ts` guarda a partida no IndexedDB |
| `scripts/build-sw.ts` | Service worker com a lista exata de arquivos do build |

### Escolhas

- **Sem etapa de build no servidor.** O Node 22 executa TypeScript direto, e `node:sqlite` evita dependência nativa. O módulo ainda é marcado como experimental e mostra um aviso na partida do servidor.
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
- O servidor não registra requisições, nomes ou palavras. Encerrar a sala apaga os dados na hora. Salas sem uso por 24 horas são apagadas em até 15 minutos.
- O navegador pode descartar dados locais se o aparelho ficar sem espaço ou em aba anônima.

## O que foi verificado

**Em navegador (Chromium automatizado):** 53 testes de unidade e API e 10 de ponta a ponta. Incluem a coleta com quatro navegadores isolados, leitura do QR Code, convidados desconectados, quatro rodadas com 48 acertos sem rede, recarga offline no meio do turno, perda de resposta ao fechar, pulos, abas duplicadas e layout em 320 × 568, 390 × 844 e texto a 150%.

**Ainda não verificado:** celulares físicos, Safari/iOS, Firefox, vibração e tela sempre acesa em aparelho real, construção da imagem Docker e publicação com HTTPS. O túnel acima também não foi executado.
