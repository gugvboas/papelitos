import '@fontsource-variable/bricolage-grotesque/wght.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { APP_NAME } from '../shared/config.ts'
import { App } from './App.tsx'
import { registerServiceWorker } from './lib/offline.ts'
import './styles.css'

document.title = APP_NAME
registerServiceWorker()
createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>)
