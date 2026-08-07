import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { captureInstallPrompt } from './lib/offline/install-prompt'
import { registerServiceWorker } from './lib/offline/register-sw'

// Must run before React mounts — `beforeinstallprompt` can fire early and
// only fires once; missing it means InstallBanner never gets a real
// Android install button for the rest of the session.
captureInstallPrompt()
registerServiceWorker()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
