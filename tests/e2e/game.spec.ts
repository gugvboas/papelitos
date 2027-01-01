import { expect, test, type Page } from '@playwright/test'
import jsQR from 'jsqr'
import { PNG } from 'pngjs'
import { beat, beginTurn, button, closeRoom, createRoom, join, newPerson, press, readyRoom, sendWords, wordsFor } from './helpers.ts'

const score = async (p: Page) => {
  const read = async (t: number) => Number((await p.getByTestId(`score-${t}`).textContent())!.replace('−', '-'))
  return [await read(0), await read(1)] as const
}
const cardText = async (p: Page) => (await p.getByTestId('card').textContent())!
const hit = async (p: Page) => { await press(p, 'Acertou'); await beat(p) }

test('percurso decisivo: quatro celulares na coleta, um só aparelho sem rede até 60 acertos', async ({ browser, page: host }) => {
  test.setTimeout(180_000)
  const code = await createRoom(host)

  // Três formas de entrada: QR Code, link e código digitado.
  const png = PNG.sync.read(await host.locator('.qr').screenshot())
  const qrUrl = jsQR(new Uint8ClampedArray(png.data), png.width, png.height)!.data
  expect(qrUrl).toMatch(new RegExp(`/sala/${code}$`))
  expect(qrUrl).not.toMatch(/localhost|127\.0\.0\.1/)

  const [ju, bia, leo] = [await newPerson(browser), await newPerson(browser), await newPerson(browser)]
  let juTraffic = ''
  ju.on('response', async (r) => { if (r.url().includes('/api/')) juTraffic += await r.text().catch(() => '') })

  await join(ju, qrUrl, 'Ju', wordsFor('Ju'))
  await join(bia, `/sala/${code}`, 'Bia', wordsFor('Bia'))
  await leo.goto('/')
  await leo.getByLabel('Recebeu um código?').fill(code.toLowerCase())
  await press(leo, 'Entrar com código')
  await leo.getByLabel('Apelido').fill('ju')
  await press(leo, 'Entrar na sala')
  await expect(leo.getByText('Já tem alguém com esse nome.')).toBeVisible()
  await leo.getByLabel('Apelido').fill('Leo')
  await press(leo, 'Entrar na sala')

  // Fechamento bloqueado enquanto falta gente.
  await expect(host.getByText('Faltam as palavras de Gu e Leo')).toBeVisible()
  await expect(button(host, 'Fechar sala e jogar')).toBeDisabled()
  await sendWords(leo, wordsFor('Leo'))
  await press(host, /Minhas palavras/)
  await sendWords(host, wordsFor('Gu'))
  await press(host, 'Voltar para a sala')

  // Recarregar mantém a inscrição, e ninguém vira anfitrião pelo convite.
  await bia.reload()
  await expect(bia.getByRole('heading', { name: 'Palavras enviadas' })).toBeVisible()
  await expect(button(bia, 'Fechar sala e jogar')).toHaveCount(0)

  await ju.waitForTimeout(2500)
  for (const other of ['Gu', 'Bia', 'Leo']) expect(juTraffic).not.toContain(`coisa ${other}`)
  for (const p of [ju, bia, leo]) await p.context().close()

  await expect(host.getByText('4 de 4 prontas')).toBeVisible()
  await closeRoom(host)
  await expect(host.getByText('Recarregar a página sem internet também funciona.')).toBeVisible({ timeout: 15_000 })
  await host.context().setOffline(true)

  await press(host, 'Iniciar partida')
  const all = ['Gu', 'Ju', 'Bia', 'Leo'].flatMap(wordsFor).sort()
  for (let round = 0; round < 5; round++) {
    const seen: string[] = []
    await beginTurn(host)
    for (let i = 0; i < 12; i++) {
      seen.push(await cardText(host))
      if (round === 1 && i === 5) {
        // Recarga sem rede no meio do turno: volta escondido e com o mesmo placar.
        await host.reload()
        await expect(host.getByText('Carta escondida')).toBeVisible()
        await expect(host.getByText(seen[5]!)).toHaveCount(0)
        await expect(host.getByText('7 restantes')).toBeVisible()
        await press(host, /Toque para ver/)
        await expect(host.getByTestId('card')).toHaveText(seen[5]!)
        await beat(host)
      }
      if (round === 4 && i === 0) {
        // Estátua: a palavra some sozinha, e a próxima só libera o acerto depois de vista.
        await expect(host.getByText('Palavra escondida')).toBeVisible({ timeout: 4000 })
        await hit(host)
        await expect(button(host, /^Acertou/)).toBeDisabled()
        await press(host, /Toque para ver/)
        await beat(host)
        continue
      }
      await hit(host)
    }
    expect(seen.sort()).toEqual(all)
    await expect(host.getByRole('heading', { name: 'Acabaram os papelitos!' })).toBeVisible()
    await press(host, round < 4 ? /^Ir para/ : 'Ver resultado final')
  }
  await expect(host.getByRole('heading', { name: /venceu!$/ })).toBeVisible()
  expect([...(await score(host))].sort()).toEqual([24, 36])

  await beat(host)
  await press(host, 'Jogar de novo com as mesmas palavras')
  await expect(host.getByRole('heading', { name: 'Pronto para jogar' })).toBeVisible()
  expect(await host.title()).toBe('Papelitos')
})

test('queda de rede ao fechar recupera o mesmo pacote', async ({ browser, page: host }) => {
  await readyRoom(browser, host)
  const packages: string[] = []
  await host.route('**/close', async (route) => {
    const res = await route.fetch()
    packages.push(await res.text())
    // O servidor fechou, mas a primeira resposta se perde.
    if (packages.length === 1) await route.abort()
    else await route.fulfill({ response: res })
  })
  await press(host, 'Fechar sala e jogar')
  await host.getByRole('dialog').getByRole('button', { name: 'Fechar sala e jogar' }).click()
  // A sala aparece fechada e oferece a recuperação.
  await press(host, /Abrir a partida|Tentar de novo/)
  await expect(host.getByRole('heading', { name: 'Pronto para jogar' })).toBeVisible()
  expect(packages[1]).toBe(packages[0])
})

test('pulos com cota e custo, toque duplo, desfazer, pausa e fim do tempo', async ({ browser, page: host }) => {
  await readyRoom(browser, host, {
    setup: async (p) => {
      await p.getByRole('radio', { name: 'Limitados' }).check()
      await p.getByRole('radio', { name: '−2 pontos' }).check()
    },
  })
  await expect(host.getByText('2 pulos por turno, −2 pt cada')).toBeVisible()
  await closeRoom(host)
  await press(host, 'Iniciar partida')
  await beginTurn(host)

  const skip = button(host, /^Pular/)
  await expect(skip).toContainText('2 restantes no turno · −2\u00a0pt')
  const first = await cardText(host)
  await skip.dblclick()
  await expect(host.getByText('−2 no turno')).toBeVisible()
  await expect(skip).toContainText('1 restante no turno')
  await press(host, 'Desfazer pulo')
  await expect(host.getByTestId('card')).toHaveText(first)
  await expect(host.getByText('0 no turno')).toBeVisible()
  await beat(host)
  await skip.click(); await beat(host)
  await skip.click(); await beat(host)
  await expect(skip).toBeDisabled()
  await expect(skip).toContainText('cota esgotada no turno')
  await hit(host)

  // Voltar do navegador vira pausa e nunca mostra carta.
  const open = await cardText(host)
  await host.goBack()
  await expect(host.getByRole('heading', { name: 'Pausado' })).toBeVisible()
  await expect(host.getByText(open)).toHaveCount(0)
  const saved = await host.locator('.countdown').textContent()
  await host.waitForTimeout(1500)
  await expect(host.locator('.countdown')).toHaveText(saved!)
  await press(host, 'Continuar')
  await expect(host.getByTestId('card')).toBeVisible({ timeout: 6000 })
  expect(await cardText(host)).toBe(open)

  // Adianta o relógio do aparelho para além do prazo.
  await host.evaluate(() => {
    const real = Date.now
    Date.now = () => real() + 61_000
  })
  await expect(host.getByRole('heading', { name: 'Tempo!' })).toBeVisible()
  await expect(host.getByText(open)).toHaveCount(0)
  await beat(host)
  await press(host, 'Desfazer último acerto')
  await expect(host.getByText('Restam 12 na rodada')).toBeVisible()
  await beat(host)
  await press(host, /^Passar para o time/)
  await expect(host.getByRole('heading', { name: /^Passe o celular para/ })).toBeVisible()
})

test('trocar de aba esconde a carta com o prazo correndo', async ({ browser, page: host }) => {
  await readyRoom(browser, host)
  await closeRoom(host)
  await press(host, 'Iniciar partida')
  await beginTurn(host)
  const word = await cardText(host)
  const setHidden = (hidden: boolean) => host.evaluate((h) => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => h })
    document.dispatchEvent(new Event('visibilitychange'))
  }, hidden)
  await setHidden(true)
  await setHidden(false)
  await expect(host.getByText('Carta escondida')).toBeVisible()
  await expect(host.getByText(word)).toHaveCount(0)
  await expect(button(host, 'Acertou')).toBeDisabled()
  const before = await host.locator('.timer span').textContent()
  await host.waitForTimeout(1500)
  await expect(host.locator('.timer span')).not.toHaveText(before!)
  await press(host, /Toque para ver/)
  await expect(host.getByTestId('card')).toHaveText(word)
  await expect(button(host, 'Acertou')).toBeEnabled()
})

test('duas abas do mesmo aparelho não comandam a partida juntas', async ({ browser, page: host }) => {
  await readyRoom(browser, host)
  await closeRoom(host)
  const second = await host.context().newPage()
  await second.goto('/')
  await press(second, /Continuar partida/)
  await expect(second.getByRole('heading', { name: 'Pronto para jogar' })).toBeVisible()
  await expect(host.getByRole('heading', { name: 'Partida aberta em outra aba' })).toBeVisible()
  await press(host, 'Jogar nesta aba')
  await expect(host.getByRole('heading', { name: 'Pronto para jogar' })).toBeVisible()
  await expect(second.getByRole('heading', { name: 'Partida aberta em outra aba' })).toBeVisible()
})

test('organizador não joga; remoção, movimento e regras por rodada na sala', async ({ browser, page: host }) => {
  const code = await createRoom(host, { organizer: true })
  await expect(button(host, /Minhas palavras/)).toHaveCount(0)
  const people: Page[] = []
  for (const n of ['Ju', 'Bia', 'Leo', 'Rui', 'Extra']) {
    const p = await newPerson(browser)
    await join(p, `/sala/${code}`, n, wordsFor(n))
    people.push(p)
  }
  await expect(host.getByText('5 de 5 prontas')).toBeVisible()
  await press(host, 'Remover Extra')
  await host.getByRole('dialog').getByRole('button', { name: 'Remover' }).click()
  await expect(host.getByText('4 de 4 prontas')).toBeVisible()
  await expect(people[4]!.getByText('Sua inscrição foi removida')).toBeVisible()

  await press(host, 'Mover Ju para o time Turquesa')
  await expect(host.getByText('Time Coral: falta 1 pessoa')).toBeVisible()
  await expect(button(host, 'Fechar sala e jogar')).toBeDisabled()
  await press(host, 'Sortear equipes')
  await expect(button(host, 'Fechar sala e jogar')).toBeEnabled()

  await press(host, 'Ajustar')
  await host.getByLabel('Personalizar por rodada').click()
  await host.locator('summary').first().click()
  await host.getByRole('radio', { name: 'Sem pulos' }).first().check()
  await host.getByLabel('Personalizar por rodada').click()
  await expect(host.getByRole('heading', { name: 'Voltar à regra única?' })).toBeVisible()
  await host.getByRole('dialog').getByRole('button', { name: 'Cancelar' }).click()
  await press(host, 'Salvar regras')
  await expect(host.getByText('Uma frase: Sem pulos')).toBeVisible()

  await closeRoom(host)
  await expect(host.locator('.teams li')).toHaveCount(4)
  await expect(host.getByText('Os 12 papelitos estão gravados')).toBeVisible()
  await expect(host.locator('.teams')).not.toContainText('Gu')
  await expect(people[0]!.getByRole('heading', { name: 'Pode guardar o celular' })).toBeVisible()
  await press(host, 'Iniciar partida')
  await beginTurn(host)
  await expect(button(host, /^Pular/)).toBeDisabled()
  await expect(button(host, /^Pular/)).toContainText('proibido nesta rodada')
})

test('falha no envio preserva o rascunho, inclusive após recarga', async ({ browser, page: host }) => {
  const code = await createRoom(host)
  const ju = await newPerson(browser)
  await join(ju, `/sala/${code}`, 'Ju')
  await ju.getByLabel('Palavra 1').fill('um')
  await ju.getByLabel('Palavra 1').press('Enter')
  await expect(ju.getByLabel('Palavra 2')).toBeFocused()
  await ju.getByLabel('Palavra 2').fill('UM ')
  await ju.getByLabel('Palavra 3').fill('três')
  await press(ju, 'Enviar palavras')
  await expect(ju.getByText('Você já escreveu essa.')).toBeVisible()
  await ju.getByLabel('Palavra 2').fill('dois')
  await ju.route('**/words', (r) => r.abort())
  await press(ju, 'Enviar palavras')
  await expect(ju.getByRole('alert').first()).toContainText('Sem conexão')
  await ju.unroute('**/words')
  await ju.reload()
  await expect(ju.getByLabel('Palavra 2')).toHaveValue('dois')
  await press(ju, 'Enviar palavras')
  await expect(ju.getByRole('heading', { name: 'Palavras enviadas' })).toBeVisible()
  await press(ju, 'Editar minhas palavras')
  await expect(ju.getByText('Só vale a última versão confirmada')).toBeVisible()
  await expect(ju.getByLabel('Palavra 3')).toHaveValue('três')
})

test('celular emprestado: anfitrião e convidada inscrevem quem está sem aparelho', async ({ browser, page: host }, info) => {
  await host.setViewportSize({ width: 320, height: 568 })
  const lend = async (p: Page, name: string) => {
    await press(p, 'Adicionar alguém por este celular')
    await p.getByLabel('Seu apelido').fill(name)
    for (const [i, w] of wordsFor(name).entries()) await p.getByLabel(`Palavra ${i + 1}`).fill(w)
  }
  const code = await createRoom(host)
  await press(host, /Minhas palavras/)
  await sendWords(host, wordsFor('Gu'))
  await press(host, 'Voltar para a sala')
  await lend(host, 'Bia')
  await host.screenshot({ path: info.outputPath('emprestar.png'), fullPage: true })
  await press(host, 'Enviar e devolver o celular')
  await expect(host.getByRole('heading', { name: 'Tudo certo, Bia!' })).toBeVisible()
  await host.screenshot({ path: info.outputPath('devolver.png') })
  await press(host, 'Celular devolvido')
  await expect(host.getByText('2 de 2 prontas')).toBeVisible()
  await host.screenshot({ path: info.outputPath('sala.png'), fullPage: true })
  expect(await host.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)

  const ju = await newPerson(browser)
  await join(ju, `/sala/${code}`, 'Ju', wordsFor('Ju'))
  await lend(ju, 'bia')
  await press(ju, 'Enviar e devolver o celular')
  await press(ju, 'Usar “bia 2”')
  await ju.getByLabel('Seu apelido').fill('Leo')

  // O servidor recebe, mas a resposta se perde e a página recarrega: reenviar não duplica.
  await ju.route('**/members', async (r) => { await r.fetch(); await r.abort() })
  await press(ju, 'Enviar e devolver o celular')
  await expect(ju.getByRole('alert').first()).toContainText('Sem conexão')
  await ju.unroute('**/members')
  await ju.reload()
  await expect(ju.getByLabel('Palavra 3')).toHaveValue('coisa bia 3')
  await press(ju, 'Enviar e devolver o celular')
  await press(ju, 'Celular devolvido')
  await expect(ju.getByText('Leo entrou por este celular')).toBeVisible()
  await expect(ju.getByText('coisa bia')).toHaveCount(0)
  await ju.screenshot({ path: info.outputPath('convidada.png'), fullPage: true })

  await expect(host.getByText('4 de 4 prontas')).toBeVisible()
  await closeRoom(host)
  await expect(host.getByText('Os 12 papelitos estão gravados')).toBeVisible()
  await expect(ju.getByText(/^Leo joga pelo time/)).toBeVisible()
})

test('um toque esconde a palavra, e o acerto só libera depois de ver a próxima', async ({ browser }) => {
  const context = await browser.newContext({ hasTouch: true, isMobile: true, viewport: { width: 320, height: 568 } })
  const host = await context.newPage()
  await readyRoom(browser, host)
  await closeRoom(host)
  await press(host, 'Iniciar partida')
  await beginTurn(host)
  const word = await cardText(host)
  const right = button(host, /^Acertou/)
  await button(host, /Toque para esconder/).tap()
  await expect(host.getByText('Palavra escondida')).toBeVisible()
  await expect(host.getByText(word)).toHaveCount(0)
  await expect(right).toBeEnabled()
  await beat(host)
  const shot = (n: string) => host.screenshot({ path: test.info().outputPath(`${n}.png`) })
  await shot('escondida')

  // Toque duplo, e mais um bem depois: conta um acerto só.
  await right.dblclick()
  await expect(host.getByText('✓ Acertou!')).toBeVisible()
  await expect(host.getByText('11 restantes')).toBeVisible()
  await beat(host)
  await shot('nova')
  await expect(right).toBeDisabled()
  await right.click({ force: true })
  await expect(host.getByText('11 restantes')).toBeVisible()
  await expect(host.getByText(/^coisa /)).toHaveCount(0)

  await button(host, /Toque para ver/).tap()
  expect(await cardText(host)).not.toBe(word)
  await beat(host)
  await right.tap()
  await expect(host.getByText('10 restantes')).toBeVisible()
  await expect(host.getByTestId('card')).toBeVisible()
  await context.close()
})

test('na mímica a palavra se esconde sozinha; nas outras rodadas, não', async ({ browser, page: host }) => {
  await readyRoom(browser, host)
  await closeRoom(host)
  await press(host, 'Iniciar partida')
  const hidden = host.getByText('Palavra escondida')
  await beginTurn(host)
  await host.waitForTimeout(3500)
  await expect(hidden).toHaveCount(0)
  for (let round = 0; round < 2; round++) {
    if (round) await beginTurn(host)
    for (let i = 0; i < 12; i++) await hit(host)
    await press(host, /^Ir para/)
  }
  await beat(host)
  await press(host, 'Estou com o celular')
  await expect(host.getByText('se esconde sozinha em 3 segundos')).toBeVisible()
  await beat(host)
  await press(host, 'Começar')
  await expect(host.getByTestId('card')).toBeVisible({ timeout: 6000 })
  const word = await cardText(host)
  await host.waitForTimeout(1200)
  await host.screenshot({ path: test.info().outputPath('mimica.png') })
  await expect(host.getByTestId('card')).toHaveText(word)
  await expect(hidden).toBeVisible({ timeout: 3000 })
  await expect(host.getByText(word)).toHaveCount(0)

  // Acerto sem tocar na carta: a próxima vem travada; vista, ela também some sozinha.
  await beat(host)
  await press(host, 'Acertou')
  await expect(host.getByText('✓ Acertou!')).toBeVisible()
  await expect(button(host, /^Acertou/)).toBeDisabled()
  await beat(host)
  await press(host, /Toque para ver/)
  await expect(host.getByTestId('card')).toBeVisible()
  await expect(hidden).toBeVisible({ timeout: 4000 })
  await expect(button(host, /^Acertou/)).toBeEnabled()
  await expect(host.getByText('11 restantes')).toBeVisible()
})

test('se o código do app não chega, a página se recupera ou explica, sem ficar em branco', async ({ browser }) => {
  const open = async (failures: number) => {
    const p = await (await browser.newContext({ serviceWorkers: 'block' })).newPage()
    let asked = 0
    await p.route('**/assets/*.js', (r) => (++asked <= failures ? r.fulfill({ status: 404, body: '' }) : r.continue()))
    await p.goto('/')
    return p
  }
  const [blip, down] = await Promise.all([open(2), open(4)])
  await expect(button(blip, 'Criar sala')).toBeVisible({ timeout: 15_000 })
  await expect(down.getByText('Não consegui abrir o jogo')).toBeVisible({ timeout: 20_000 })
  await press(down, 'Tentar de novo')
  await expect(button(down, 'Criar sala')).toBeVisible()
})

test('página de outra versão não entra no cache offline', async ({ browser }) => {
  const context = await browser.newContext()
  let stale = true
  // A instalação busca '/' pelo service worker; a navegação recebe a página certa.
  await context.route('**/', async (r) => {
    if (!r.request().serviceWorker() || !stale) return r.continue()
    stale = false
    await r.fulfill({ contentType: 'text/html', body: '<script type="module" src="/assets/index-antigo.js"></script>' })
  })
  const p = await context.newPage()
  await p.goto('/')
  await expect.poll(() => stale).toBe(false)
  await p.waitForTimeout(1000)
  expect(await p.evaluate(() => caches.keys())).toEqual([])
  await p.reload()
  await expect.poll(() => p.evaluate(async () => !!(await caches.match('/'))), { timeout: 10_000 }).toBe(true)
  await p.context().setOffline(true)
  await p.reload()
  await expect(button(p, 'Criar sala')).toBeVisible()
})

test('sala criada antes da Estátua segue com quatro rodadas', async ({ browser, page: host }) => {
  await host.route('**/api/rooms', async (r) => {
    const body = r.request().postDataJSON()
    await r.continue({ postData: JSON.stringify({ ...body, rules: body.rules.slice(0, 4) }) })
  })
  await readyRoom(browser, host)
  await press(host, 'Ajustar')
  await host.getByLabel('Personalizar por rodada').click()
  await expect(host.locator('.rules-editor summary')).toHaveCount(4)
  await press(host, 'Salvar regras')
  await press(host, 'Fechar sala e jogar')
  await expect(host.getByText('12 papelitos, os mesmos nas 4 rodadas.')).toBeVisible()
  await press(host, 'Voltar para a sala')
  await closeRoom(host)
  await press(host, 'Iniciar partida')
  await beginTurn(host)
  await expect(host.getByText('1 de 4 · Uma frase')).toBeVisible()
})
