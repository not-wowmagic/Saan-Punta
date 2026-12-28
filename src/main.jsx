import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'
import { registerServiceWorker } from './utils/service-worker'

// Service worker (PR-14 slice 6). Production only: /sw.js is emitted by the
// build (vite.config.js), so dev has none and never registers one; dev
// unregisters defensively instead. The module also tolerates a missing
// container, so no probe is needed here. See src/utils/service-worker.js.
registerServiceWorker({
  isProd: import.meta.env.PROD,
  baseUrl: import.meta.env.BASE_URL,
  container: navigator.serviceWorker,
  windowImpl: window,
})

const rootElement = document.getElementById('root')

if (!rootElement) {
  throw new Error('Missing #root element')
}

createRoot(rootElement).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
