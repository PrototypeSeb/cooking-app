/**
 * Phase 2B (§8.4/§8.3) — "Home-screen-installed PWAs are exempt" from
 * Safari's 7-day storage eviction; a browser tab isn't. Installation is a
 * functional requirement, not a nicety, so InstallBanner.tsx needs to know
 * both whether the app is already installed (`isStandalone`) and, on
 * Android/Chrome, whether it CAN trigger the install prompt itself.
 *
 * `beforeinstallprompt` only fires once, early, and only Chrome/Android
 * supports it — iOS Safari never fires it; there's no programmatic
 * Add-to-Home-Screen trigger on iOS at all, which is why InstallBanner
 * falls back to manual instructions there. `captureInstallPrompt` is called
 * from src/main.tsx before React renders so the event can't be missed.
 */
interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

let deferredPrompt: BeforeInstallPromptEvent | null = null

type Listener = () => void
const listeners = new Set<Listener>()

export function captureInstallPrompt(): void {
  if (typeof window === 'undefined') return
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault()
    deferredPrompt = e as BeforeInstallPromptEvent
    listeners.forEach((cb) => cb())
  })
  window.addEventListener('appinstalled', () => {
    deferredPrompt = null
    listeners.forEach((cb) => cb())
  })
}

export function canPromptInstall(): boolean {
  return deferredPrompt !== null
}

export function subscribeInstallPrompt(cb: Listener): () => void {
  listeners.add(cb)
  return () => {
    listeners.delete(cb)
  }
}

export async function promptInstall(): Promise<'accepted' | 'dismissed' | 'unavailable'> {
  if (!deferredPrompt) return 'unavailable'
  const evt = deferredPrompt
  deferredPrompt = null
  await evt.prompt()
  const choice = await evt.userChoice
  return choice.outcome
}

/** `display-mode: standalone` covers Android/desktop; iOS Safari needs its own (non-standard) `navigator.standalone` flag. */
export function isStandalone(): boolean {
  if (typeof window === 'undefined') return false
  const mediaStandalone = window.matchMedia?.('(display-mode: standalone)').matches ?? false
  const iosStandalone = (window.navigator as Navigator & { standalone?: boolean }).standalone === true
  return mediaStandalone || iosStandalone
}

export function isIOS(): boolean {
  if (typeof navigator === 'undefined') return false
  return /iphone|ipad|ipod/i.test(navigator.userAgent)
}
