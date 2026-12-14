import { useEffect, useState } from 'react'
import { isDemoMode, resetDemoSandbox, subscribeDemoMode } from '../lib/demo'

/**
 * Quiet top bar shown exclusively on the public demo deployment
 * (`cooking-demo.sebastianmoronta.com`). Communicates immediately that
 * visitors can click/check off/plan freely without affecting anyone else
 * and offers a one-click reset back to the curated showcase state.
 */
export function DemoBanner() {
  const [demo, setDemo] = useState(isDemoMode)
  const [resetting, setResetting] = useState(false)

  useEffect(() => subscribeDemoMode(setDemo), [])

  if (!demo) return null

  async function handleReset() {
    setResetting(true)
    await resetDemoSandbox()
  }

  return (
    <div className="border-b border-sage-200 bg-sage-50 px-4 py-2 text-xs text-sage-900">
      <div className="mx-auto flex max-w-5xl items-center justify-between gap-3">
        <span className="flex items-center gap-2 font-medium">
          <span className="inline-block h-2 w-2 shrink-0 rounded-full bg-sage-600" aria-hidden />
          <span>
            <strong className="font-bold">Live Demo</strong> — Interactive sandbox with curated sample data. Your changes stay local to this browser.
          </span>
        </span>
        <button
          type="button"
          onClick={handleReset}
          disabled={resetting}
          className="inline-flex min-h-9 shrink-0 items-center rounded-full border border-sage-300 bg-neutral-0 px-3 text-xs font-bold text-sage-900 hover:bg-sage-100 disabled:opacity-50"
        >
          {resetting ? 'Resetting…' : 'Reset demo'}
        </button>
      </div>
    </div>
  )
}
