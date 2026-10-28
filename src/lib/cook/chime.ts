/**
 * Synthesized Web Audio timer chime (Expansion §2.3.4).
 *
 * - Zero audio assets to precache: uses a two-tone oscillator (880 Hz → 660 Hz).
 * - Unlocked inside the user tap that starts a timer (`unlockTimerAudio`),
 *   satisfying iOS WebKit's user-gesture requirement.
 * - Sets `navigator.audioSession.type = 'playback'` where available (Safari 17+)
 *   so the chime plays through the media channel rather than being silenced like
 *   a ringtone.
 * - Triggers `navigator.vibrate` where supported (Android; no-op on iOS).
 */

export const CHIME_REPEAT_MS = 4000
export const CHIME_MAX_DURATION_MS = 60_000

let sharedContext: AudioContext | null = null

function getAudioContextConstructor(): (new () => AudioContext) | null {
  if (typeof window === 'undefined') return null
  const w = window as unknown as {
    AudioContext?: new () => AudioContext
    webkitAudioContext?: new () => AudioContext
  }
  return w.AudioContext ?? w.webkitAudioContext ?? null
}

/**
 * Call inside the pointer/click handler that starts a timer so iOS Safari
 * unlocks the AudioContext under a real user gesture.
 */
export function unlockTimerAudio(): void {
  try {
    if (typeof navigator !== 'undefined' && 'audioSession' in navigator) {
      const session = (navigator as unknown as { audioSession?: { type?: string } }).audioSession
      if (session) session.type = 'playback'
    }
    const Ctor = getAudioContextConstructor()
    if (!Ctor) return
    if (!sharedContext) {
      sharedContext = new Ctor()
    }
    if (sharedContext.state === 'suspended') {
      void sharedContext.resume?.()
    }
  } catch {
    // Degrade silently when Web Audio is unavailable or blocked
  }
}

/**
 * Plays one two-tone chime pulse (880 Hz then 660 Hz) and vibrates if supported.
 * Never throws.
 */
export function playChimePulse(): void {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate([180, 80, 180])
    }
  } catch {
    // Ignore vibration errors
  }

  try {
    const Ctor = getAudioContextConstructor()
    if (!Ctor) return
    if (!sharedContext) {
      sharedContext = new Ctor()
    }
    if (sharedContext.state === 'suspended') {
      void sharedContext.resume?.()
    }

    const now = sharedContext.currentTime
    const notes: ReadonlyArray<readonly [number, number, number]> = [
      [880, now, 0.16],
      [660, now + 0.18, 0.24],
    ]

    for (const [freq, start, duration] of notes) {
      const osc = sharedContext.createOscillator()
      const gain = sharedContext.createGain()
      osc.type = 'sine'
      osc.frequency.setValueAtTime(freq, start)

      gain.gain.setValueAtTime(0.001, start)
      gain.gain.exponentialRampToValueAtTime(0.25, start + 0.02)
      gain.gain.exponentialRampToValueAtTime(0.001, start + duration)

      osc.connect(gain)
      gain.connect(sharedContext.destination)
      osc.start(start)
      osc.stop(start + duration + 0.02)
    }
  } catch {
    // Visual banner still alerts the cook if audio fails
  }
}

/** Test-only helper to reset the singleton AudioContext between unit tests. */
export function resetTimerAudioForTests(): void {
  sharedContext = null
}

