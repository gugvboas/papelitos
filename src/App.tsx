import { normalizeCode } from '../shared/text.ts'
import { usePath } from './lib/router.ts'
import { CreateRoom } from './screens/CreateRoom.tsx'
import { Game } from './screens/Game.tsx'
import { Home } from './screens/Home.tsx'
import { Room } from './screens/Room.tsx'

export function App() {
  const path = usePath()
  if (path === '/criar') return <CreateRoom />
  if (path === '/jogo') return <Game />
  const room = /^\/sala\/([^/]+)\/?$/.exec(path)
  if (room) {
    const code = normalizeCode(room[1]!)
    return <Room key={code} code={code} />
  }
  return <Home />
}
