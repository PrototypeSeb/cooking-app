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

// iOS Safari ignores `user-scalable=no` in the browser (it honors it only
// in standalone/home-screen mode), so pinch-zoom needs blocking directly.
// `gesturestart` is WebKit-only and unknown to the DOM lib types, hence
// the string event name on `document`. Nothing in this app is worth
// zooming into and zooming cuts off buttons and warps the layout — this
// is a deliberate accessibility trade-off the user asked for, not an
// oversight to "fix" later.
for (const evt of ['gesturestart', 'gesturechange', 'gestureend']) {
  document.addEventListener(evt, (e) => e.preventDefault(), { passive: false })
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
