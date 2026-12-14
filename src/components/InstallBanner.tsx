import { useEffect, useState } from 'react'
import { isDemoMode } from '../lib/demo'
import { canPromptInstall, isIOS, isStandalone, promptInstall, subscribeInstallPrompt } from '../lib/offline/install-prompt'

/**
 * §8.4: "Home-screen-installed PWAs are exempt" from Safari's 7-day
 * storage eviction — installation is a functional requirement, not a
 * nicety, and this is also the "detect it's running in a browser tab and
 * warn" requirement (the same signal, `!isStandalone()`, covers both).
 *
 * Deliberately a persistent banner, not a hard modal that blocks the rest
 * of the app: iOS gives no reliable same-session confirmation that
 * Add-to-Home-Screen actually happened (no `beforeinstallprompt`, no
 * programmatic trigger at all), and a true block risks locking Maizah out
 * of the app at the exact moment she's standing in the store. Dismissing
 * only silences it for the rest of the day — it comes back tomorrow if
 * still not installed, never suppressed for good.
 */
const DISMISS_KEY = 'cooking-app:install-banner-dismissed'

function isDismissedToday(): boolean {
  try {
    return localStorage.getItem(DISMISS_KEY) === new Date().toDateString()
  } catch {
    return false
  }
}

export function InstallBanner() {
  const [dismissed, setDismissed] = useState(isDismissedToday)
  const [canInstall, setCanInstall] = useState(canPromptInstall)
  const [justInstalled, setJustInstalled] = useState(false)
  const [expanded, setExpanded] = useState(false)
  // Computed once — an actual install always relaunches the app into a
  // fresh page load (a new standalone context), so this session's value
  // can't change out from under a still-mounted banner anyway.
  const [standalone] = useState(isStandalone)

  useEffect(
    () =>
      subscribeInstallPrompt(() => {
        const can = canPromptInstall()
        setCanInstall(can)
        if (!can) setJustInstalled(true) // `appinstalled` fired and cleared the deferred prompt.
      }),
    [],
  )

  if (isDemoMode() || standalone || dismissed || justInstalled) return null

  function dismiss() {
    try {
      localStorage.setItem(DISMISS_KEY, new Date().toDateString())
    } catch {
      // Storage unavailable (private mode / strict browser settings) — still dismiss for this mount.
    }
    setDismissed(true)
  }

  async function handleInstallClick() {
    const outcome = await promptInstall()
    if (outcome === 'accepted') setJustInstalled(true)
  }

  return (
    <div className="border-b border-accent-200 bg-accent-50 px-4 py-2 text-sm text-accent-900 lg:hidden">
      <div className="mx-auto flex max-w-3xl items-center gap-3">
        <span className="flex-1">
          Install this app to your home screen for full offline grocery shopping.
        </span>
        {canInstall ? (
          <button type="button" onClick={handleInstallClick} className="inline-flex min-h-11 shrink-0 items-center rounded-full bg-accent-700 px-4 text-xs font-bold text-white">
            Install
          </button>
        ) : (
          <button type="button" onClick={() => setExpanded((v) => !v)} className="inline-flex min-h-11 shrink-0 items-center px-2 text-xs font-bold text-accent-800 underline">
            How?
          </button>
        )}
        <button type="button" onClick={dismiss} aria-label="Dismiss for today" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-accent-800">
          ✕
        </button>
      </div>
      {expanded && !canInstall && (
        <p className="mx-auto mt-1.5 max-w-3xl text-xs text-accent-800">
          {isIOS()
            ? 'Tap the Share icon, then "Add to Home Screen."'
            : 'Open your browser menu and choose "Add to Home Screen" or "Install app."'}
        </p>
      )}
    </div>
  )
}
