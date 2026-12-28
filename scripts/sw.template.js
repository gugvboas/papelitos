// Guarda só os arquivos estáticos do app. Respostas de /api nunca entram em cache.
const CACHE = 'app-__VERSION__'
const FILES = "__FILES__"

self.addEventListener('install', (event) => {
  // addAll é tudo ou nada: se o cache existe com '/', está completo.
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE)
    await cache.addAll(FILES)
    // Durante uma publicação, a página pode vir de outra versão e apontar para um código que não está aqui.
    const page = await (await cache.match('/')).text()
    if (!FILES.some((f) => f.endsWith('.js') && f.startsWith('/assets/') && page.includes(f))) {
      await caches.delete(CACHE)
      throw new Error('Página e código de versões diferentes; tenta de novo na próxima visita.')
    }
    await self.skipWaiting()
  })())
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', (event) => {
  const { request } = event
  const url = new URL(request.url)
  if (request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return
  const key = request.mode === 'navigate' ? '/' : url.pathname
  event.respondWith(caches.open(CACHE).then((c) => c.match(key)).then((hit) => hit ?? fetch(request)))
})
