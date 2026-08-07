/**
 * Phase 2B — registers src/sw.ts via vite-plugin-pwa's `virtual:pwa-register`
 * (the plugin is configured with `injectRegister: false`, so nothing
 * auto-registers; this is the one explicit call site, from src/main.tsx,
 * alongside install-prompt.ts's early `beforeinstallprompt` capture).
 *
 * `immediate: true` — register on load rather than waiting for a `load`
 * event; there's no meaningful "later" moment to defer to for a PWA whose
 * whole point is being usable offline from the first launch. No update
 * prompt UI: `self.skipWaiting()`/`clients.claim()` in sw.ts already make a
 * new deploy take over on next navigation, which is the right tradeoff for
 * a 2-person household app (see sw.ts's header).
 */
import { registerSW } from 'virtual:pwa-register'

export function registerServiceWorker(): void {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return
  registerSW({ immediate: true })
}
