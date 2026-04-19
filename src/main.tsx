import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'

// ── Service Worker cleanup (prevents mobile from serving stale bundles) ──────
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.getRegistrations().then(regs => {
    regs.forEach(reg => {
      reg.unregister()
      console.info('[SW] Unregistered stale service worker:', reg.scope)
    })
  }).catch(() => {/* ignore */})
}

// ── Build version log (check console to confirm latest build is loaded) ──────
console.info(`[FactLens] Build loaded at ${new Date().toISOString()}`)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
