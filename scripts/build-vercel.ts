// Monta .vercel/output (Build Output API): dist/ na CDN e a API em uma única função.
import { build } from 'esbuild'
import { cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { SECURITY_HEADERS } from '../server/headers.ts'

const root = join(import.meta.dirname, '..')
const out = join(root, '.vercel/output')
const fn = join(out, 'functions/api.func')
const json = (path: string, value: unknown) => writeFileSync(path, JSON.stringify(value, null, 2))

rmSync(out, { recursive: true, force: true })
mkdirSync(fn, { recursive: true })
cpSync(join(root, 'dist'), join(out, 'static'), { recursive: true })

await build({
  entryPoints: [join(root, 'server/vercel.ts')],
  outfile: join(fn, 'index.js'),
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  // O banco embutido só existe em desenvolvimento; pg-native é opcional.
  external: ['@electric-sql/pglite', 'pg-native'],
  footer: { js: 'module.exports = module.exports.default;' },
})
json(join(fn, 'package.json'), { type: 'commonjs' })
json(join(fn, '.vc-config.json'), {
  runtime: 'nodejs22.x', handler: 'index.js', launcherType: 'Nodejs', shouldAddHelpers: false,
  supportsResponseStreaming: true, maxDuration: 15, regions: ['gru1'],
})
json(join(out, 'config.json'), {
  version: 3,
  routes: [
    { src: '/(.*)', headers: SECURITY_HEADERS, continue: true },
    { src: '/assets/(.*)', headers: { 'cache-control': 'public, max-age=31536000, immutable' }, continue: true },
    { src: '/api/(.*)', dest: '/api' },
    { handle: 'filesystem' },
    { src: '/assets/(.*)', status: 404 },
    { src: '/(.*)', dest: '/index.html' },
  ],
  crons: [{ path: '/api/cleanup', schedule: '17 9 * * *' }],
})
console.log('.vercel/output pronto')
