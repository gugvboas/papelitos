/** O app está inteiro em cache? Se sim, recarregar sem rede funciona. */
export async function isOfflineReady(): Promise<boolean> {
  if (!('serviceWorker' in navigator) || !('caches' in window)) return false
  return !!navigator.serviceWorker.controller && !!(await caches.match('/'))
}

export async function waitOfflineReady(timeoutMs = 8000): Promise<boolean> {
  const until = Date.now() + timeoutMs
  while (Date.now() < until) {
    if (await isOfflineReady().catch(() => false)) return true
    if (!('serviceWorker' in navigator)) return false
    await new Promise((r) => setTimeout(r, 250))
  }
  return false
}

export function registerServiceWorker() {
  if (import.meta.env.PROD && 'serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => undefined)
  }
}
