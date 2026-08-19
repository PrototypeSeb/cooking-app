import { useState, type FormEvent } from 'react'
import { submitPasscode } from '../lib/api'

/**
 * Full-screen passcode entry (§8.1: one shared household passcode, no
 * accounts). The field and button sit in the lower half of the screen,
 * not centered — PRD §7.1 principle 2, "thumb-first: primary actions in
 * the bottom third," applies to the very first screen too.
 */
export function PasscodeGate({ onSuccess }: { onSuccess: () => void }) {
  const [passcode, setPasscode] = useState('')
  const [error, setError] = useState(false)
  const [submitting, setSubmitting] = useState(false)

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    if (!passcode || submitting) return
    setSubmitting(true)
    setError(false)
    const ok = await submitPasscode(passcode)
    setSubmitting(false)
    if (ok) {
      onSuccess()
    } else {
      setError(true)
      setPasscode('')
    }
  }

  return (
    <main className="flex min-h-svh flex-col justify-end bg-neutral-50 px-6 pb-12">
      <div className="mx-auto flex w-full max-w-sm flex-col gap-8">
        <div className="text-center">
          <h1 className="text-2xl font-medium text-neutral-800">Cooking App</h1>
          <p className="mt-1 text-sm text-neutral-700">Enter the household passcode</p>
        </div>
        <form onSubmit={handleSubmit} className="flex flex-col gap-3">
          <input
            type="password"
            inputMode="text"
            autoComplete="current-password"
            autoFocus
            value={passcode}
            onChange={(e) => {
              setPasscode(e.target.value)
              setError(false)
            }}
            aria-label="Household passcode"
            aria-invalid={error}
            className="w-full rounded-lg border border-neutral-300 bg-neutral-0 px-4 py-3 text-center text-lg text-neutral-800 outline-none focus:border-accent-500 focus:ring-2 focus:ring-accent-200"
          />
          {error && <p className="text-center text-sm text-red-600">That passcode didn't work — try again.</p>}
          <button
            type="submit"
            disabled={!passcode || submitting}
            className="w-full rounded-lg bg-accent-700 px-4 py-3 text-base font-medium text-white transition-colors hover:bg-accent-800 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {submitting ? 'Checking…' : 'Enter'}
          </button>
        </form>
      </div>
    </main>
  )
}
