import { Component, type ReactNode } from 'react'

/**
 * Defense-in-depth, added after a real-device finding (see docs/PROGRESS.md's
 * Phase 2B addendum): this app had no error boundary anywhere. A render-time
 * throw on any single screen — offline or not — unmounted the *entire* React
 * tree with nothing to catch it, which is what turned one screen's problem
 * into "every tab is blank, nothing works, requires a force-quit." The root
 * cause that day was a slow-to-reject fetch, not a render crash, and is
 * separately fixed (api.ts's fast offline fail) — this is the backstop for
 * whatever the next one turns out to be, known or not.
 *
 * React error boundaries have no hook equivalent — this has to be a class
 * component. App.tsx keys it by route name so switching tabs always mounts a
 * fresh boundary (no stale error state following you to an unrelated screen).
 */
interface Props {
  children: ReactNode
}

interface State {
  error: Error | null
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null }

  static getDerivedStateFromError(error: Error): State {
    return { error }
  }

  render() {
    if (this.state.error) {
      return (
        <div className="flex min-h-[50svh] flex-col items-center justify-center gap-3 p-6 text-center">
          <p className="text-sm font-medium text-neutral-600">Something went wrong loading this screen.</p>
          <p className="text-sm text-neutral-700">Try another tab, or reload if it keeps happening.</p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="mt-1 inline-flex min-h-11 items-center rounded-full bg-accent-700 px-5 text-sm font-semibold text-white hover:bg-accent-800"
          >
            Reload page
          </button>
        </div>
      )
    }
    return this.props.children
  }
}
