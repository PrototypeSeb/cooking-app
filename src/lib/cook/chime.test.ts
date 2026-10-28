import { afterEach, describe, expect, it, vi } from 'vitest'
import { playChimePulse, resetTimerAudioForTests, unlockTimerAudio } from './chime'

describe('chime', () => {
  afterEach(() => {
    resetTimerAudioForTests()
    Reflect.deleteProperty(window, 'AudioContext')
    Reflect.deleteProperty(navigator, 'vibrate')
  })

  it('degrades silently when AudioContext is absent (jsdom default)', () => {
    expect(() => unlockTimerAudio()).not.toThrow()
    expect(() => playChimePulse()).not.toThrow()
  })

  it('unlocks a suspended AudioContext and plays two oscillator tones when available', () => {
    const start = vi.fn()
    const stop = vi.fn()
    const resume = vi.fn().mockResolvedValue(undefined)

    class MockAudioContext {
      state = 'suspended'
      currentTime = 0
      destination = {}
      resume = resume
      createOscillator() {
        return {
          type: 'sine',
          frequency: { setValueAtTime: vi.fn() },
          connect: vi.fn(),
          start,
          stop,
        }
      }
      createGain() {
        return {
          gain: {
            setValueAtTime: vi.fn(),
            exponentialRampToValueAtTime: vi.fn(),
          },
          connect: vi.fn(),
        }
      }
    }

    Object.defineProperty(window, 'AudioContext', { value: MockAudioContext, configurable: true })
    const vibrate = vi.fn()
    Object.defineProperty(navigator, 'vibrate', { value: vibrate, configurable: true })

    unlockTimerAudio()
    expect(resume).toHaveBeenCalled()

    playChimePulse()
    expect(start).toHaveBeenCalledTimes(2)
    expect(stop).toHaveBeenCalledTimes(2)
    expect(vibrate).toHaveBeenCalledTimes(1)
  })
})

