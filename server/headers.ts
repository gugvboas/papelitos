/** Aplicados às páginas e à API, no servidor próprio e na Vercel. */
export const SECURITY_HEADERS = {
  'content-security-policy': [
    "default-src 'self'", "img-src 'self' data:", "style-src 'self' 'unsafe-inline'", "object-src 'none'",
    "base-uri 'none'", "form-action 'self'", "frame-ancestors 'none'",
  ].join('; '),
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
}
