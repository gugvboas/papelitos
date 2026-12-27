// Guarda só os arquivos estáticos do app. Respostas de /api nunca entram em cache.
const CACHE = 'app-__VERSION__'
const FILES = "__FILES__"

self.addEventListener('install', (event) => {
  // addAll é tudo ou nada: se o cache existe com '/', está completo.
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()))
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
