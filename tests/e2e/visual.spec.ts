import { expect, test, type Page } from '@playwright/test'
import { ROUNDS } from '../../shared/config.ts'
import { beat, beginTurn, button, closeRoom, press, readyRoom } from './helpers.ts'

const LONG = 'Aquele constrangimento extraordinariamente inconstitucional!!'.slice(0, 60)
const UNBROKEN = 'W'.repeat(60)

for (const [width, height, zoom] of [[320, 568, 1], [390, 844, 1], [390, 844, 1.5]] as const) {
  test(`cabe em ${width}x${height} com texto a ${zoom * 100}%`, async ({ browser, page: host }, info) => {
    await host.setViewportSize({ width, height })
    if (zoom !== 1) {
      await host.addInitScript((z) => addEventListener('DOMContentLoaded', () => { document.documentElement.style.fontSize = `${z * 100}%` }), zoom)
    }
    const shot = async (name: string) => {
      await host.waitForTimeout(350)
      await host.screenshot({ path: info.outputPath(`${name}.png`) })
      const overflow = await host.evaluate(() => document.documentElement.scrollWidth - innerWidth)
      expect(overflow, `${name} sem rolagem lateral`).toBeLessThanOrEqual(0)
    }
    const inside = async (p: Page, name: string | RegExp) => {
      const box = (await button(p, name).boundingBox())!
      expect(box.height).toBeGreaterThanOrEqual(48)
      expect(box.y + box.height).toBeLessThanOrEqual(height + 0.5)
    }
    await host.goto('/')
    await shot('01-inicio')
    await expect(host.getByRole('heading', { name: 'Como se joga' })).toBeVisible()
    for (const [i, r] of ROUNDS.entries()) await expect(host.getByRole('heading', { name: `${i + 1}. ${r.name}` })).toBeVisible()
    await host.screenshot({ path: info.outputPath('01-inicio-regras.png'), fullPage: true })
    await readyRoom(browser, host, {
      hostWords: [LONG, UNBROKEN, 'guarda-chuva'],
      setup: async (p) => {
        await p.getByLabel('Incluir a rodada Estátua').check()
        await shot('02-criar')
        await p.getByRole('radio', { name: 'Limitados' }).check()
        await p.getByRole('radio', { name: '−1 ponto' }).check()
      },
    })
    await shot('03-sala')
    await host.evaluate(() => scrollTo(0, 9999))
    await shot('04-sala-fim')
    await press(host, 'Fechar sala e jogar')
    await shot('05-confirmar')
    await press(host, 'Voltar para a sala')
    await closeRoom(host)
    await shot('06-pronto')
    await press(host, 'Iniciar partida')
    await shot('07-entrega')
    await beat(host)
    await press(host, 'Estou com o celular')
    await shot('08-regra')
    await beat(host)
    await press(host, 'Começar')
    await shot('09-contagem')
    await expect(host.getByTestId('card')).toBeVisible({ timeout: 6000 })
    for (const n of [/^Pular/, 'Acertou', /^Desfazer/, 'Pausar']) await inside(host, n)
    const wanted = new Set([LONG, UNBROKEN, 'guarda-chuva'])
    for (let i = 0; i < 12 && wanted.size; i++) {
      await beat(host)
      const word = (await host.getByTestId('card').textContent())!
      if (wanted.delete(word)) {
        await shot(`10-turno-${word.slice(0, 6).trim()}`)
        const fits = await host.getByTestId('card').evaluate((c) => c.scrollHeight <= c.clientHeight + 1 && c.scrollWidth <= c.clientWidth + 1)
        expect(fits, `"${word}" cabe inteira na carta`).toBe(true)
      }
      await press(host, 'Acertou')
    }
    if (await button(host, 'Pausar').isVisible()) {
      await beat(host)
      await press(host, 'Pausar')
      await shot('11-pausa')
      await beat(host)
      await press(host, 'Passar a vez')
      await host.getByRole('dialog').getByRole('button', { name: 'Passar a vez' }).click()
      await shot('12-resumo-turno')
      await beat(host)
      await press(host, /^Passar para o time/)
      await beginTurn(host)
    }
    while (await button(host, 'Acertou').isVisible()) { await press(host, 'Acertou'); await beat(host) }
    await shot('13-resumo-rodada')
    for (let r = 1; r < 5; r++) {
      await press(host, /^Ir para/)
      if (r === 4) {
        await beat(host)
        await press(host, 'Estou com o celular')
        await shot('13b-regra-estatua')
        await beat(host)
        await press(host, 'Começar')
        await expect(host.getByTestId('card')).toBeVisible({ timeout: 6000 })
        for (const n of [/^Pular/, 'Acertou', /^Desfazer/, 'Pausar']) await inside(host, n)
        await shot('13c-turno-estatua')
        await beat(host)
      } else await beginTurn(host)
      while (await button(host, 'Acertou').isVisible()) { await press(host, 'Acertou'); await beat(host) }
    }
    await press(host, 'Ver resultado final')
    await shot('14-final')
  })
}
