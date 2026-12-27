// Gera dist/sw.js com a lista exata de arquivos do build e um cache por versão.
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'

const dist = join(import.meta.dirname, '../dist')
const files = readdirSync(dist, { recursive: true, withFileTypes: true })
  .filter((f) => f.isFile() && f.name !== 'sw.js')
  .map((f) => relative(dist, join(f.parentPath, f.name)).split(sep).join('/'))
  .sort()
const digest = createHash('sha256')
for (const f of files) digest.update(f).update(readFileSync(join(dist, f)))
const template = readFileSync(join(import.meta.dirname, 'sw.template.js'), 'utf8')
const urls = files.map((f) => (f === 'index.html' ? '/' : `/${f}`))
writeFileSync(
  join(dist, 'sw.js'),
  template.replace('__VERSION__', digest.digest('hex').slice(0, 12)).replace('"__FILES__"', JSON.stringify(urls)),
)
console.log(`sw.js: ${urls.length} arquivos no cache offline`)
