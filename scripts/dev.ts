// Sobe API (3000) e Vite (5173) juntos. O Vite encaminha /api para o servidor.
import { spawn } from 'node:child_process'

const run = (cmd: string, args: string[]) => spawn(cmd, args, { stdio: 'inherit' })
const children = [
  run(process.execPath, ['--watch', 'server/index.ts']),
  run(process.execPath, ['node_modules/vite/bin/vite.js']),
]
const stop = () => { for (const c of children) c.kill() }
for (const c of children) c.on('exit', stop)
process.on('SIGINT', stop)
process.on('SIGTERM', stop)
