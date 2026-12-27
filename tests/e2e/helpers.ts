import { expect, type Browser, type Page } from '@playwright/test'

export const button = (p: Page, name: string | RegExp) => p.getByRole('button', { name })
export const press = (p: Page, name: string | RegExp) => button(p, name).click()

/** Navegador separado, sem cookies nem armazenamento em comum. */
export const newPerson = async (browser: Browser) => (await browser.newContext()).newPage()

export async function createRoom(host: Page, opts: { name?: string; organizer?: boolean; setup?: (p: Page) => Promise<void> } = {}) {
  await host.goto('/')
  await press(host, 'Criar sala')
  await host.getByLabel('Seu nome').fill(opts.name ?? 'Gu')
  if (opts.organizer) await host.getByRole('radio', { name: 'Só organizar' }).check()
  await opts.setup?.(host)
  await press(host, 'Criar sala')
  await expect(host.locator('.code')).toBeVisible()
  return (await host.locator('.code').textContent())!
}

export async function sendWords(p: Page, words: string[]) {
  for (const [i, w] of words.entries()) await p.getByLabel(`Palavra ${i + 1}`).fill(w)
  await press(p, 'Enviar palavras')
  await expect(p.getByRole('heading', { name: 'Palavras enviadas' })).toBeVisible()
}

export async function join(p: Page, url: string, name: string, words?: string[]) {
  await p.goto(url)
  await p.getByLabel('Apelido').fill(name)
  await press(p, 'Entrar na sala')
  await expect(p.getByRole('heading', { name: 'Seus papelitos' })).toBeVisible()
  if (words) await sendWords(p, words)
}

export const wordsFor = (name: string) => [1, 2, 3].map((i) => `coisa ${name} ${i}`)

/** Sala com anfitrião Gu e três convidados, tudo enviado. */
export async function readyRoom(browser: Browser, host: Page, opts: Parameters<typeof createRoom>[1] & { hostWords?: string[] } = {}) {
  const code = await createRoom(host, opts)
  const guests: Page[] = []
  for (const name of ['Ju', 'Bia', 'Leo']) {
    const p = await newPerson(browser)
    await join(p, `/sala/${code}`, name, wordsFor(name))
    guests.push(p)
  }
  await press(host, /Minhas palavras/)
  await sendWords(host, opts.hostWords ?? wordsFor('Gu'))
  await press(host, 'Voltar para a sala')
  await expect(host.getByText('4 de 4 prontas')).toBeVisible()
  return { code, guests }
}

export async function closeRoom(host: Page) {
  await press(host, 'Fechar sala e jogar')
  await host.getByRole('dialog').getByRole('button', { name: 'Fechar sala e jogar' }).click()
  await expect(host.getByRole('heading', { name: 'Pronto para jogar' })).toBeVisible()
}

/** Segura a carta, lê a palavra (e roda `during`, se houver) e solta. */
export async function peek(p: Page, during?: () => Promise<void>) {
  const box = (await p.getByTestId('card').boundingBox())!
  await p.mouse.move(box.x + box.width / 2, box.y + box.height - 20)
  await p.mouse.down()
  const word = (await p.locator('.card-word').textContent())!
  await during?.()
  await p.mouse.up()
  await expect(p.locator('.card-word')).toHaveCount(0)
  return word
}

/** Intervalo humano: toques mais próximos que isso contam como toque duplo. */
export const beat = (p: Page) => p.waitForTimeout(430)

export async function beginTurn(host: Page) {
  await beat(host)
  await press(host, 'Estou com o celular')
  await beat(host)
  await press(host, 'Começar')
  await expect(host.getByTestId('card')).toBeVisible({ timeout: 6000 })
  await beat(host)
}
