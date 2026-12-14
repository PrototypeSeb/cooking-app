import { describe, expect, it } from 'vitest'
import { isSafeHttpUrl, sanitizeHttpUrl } from './url'

describe('isSafeHttpUrl / sanitizeHttpUrl', () => {
  it('accepts http and https URLs', () => {
    expect(isSafeHttpUrl('https://example.com/recipe')).toBe(true)
    expect(isSafeHttpUrl('http://cooking.example.org/p/1')).toBe(true)
    expect(sanitizeHttpUrl('  https://example.com/a  ')).toBe('https://example.com/a')
  })

  it('rejects javascript:, data:, vbscript:, and malformed URLs', () => {
    expect(isSafeHttpUrl('javascript:alert(1)')).toBe(false)
    expect(isSafeHttpUrl('JAVASCRIPT:alert(1)')).toBe(false)
    expect(isSafeHttpUrl('data:text/html,<script>alert(1)</script>')).toBe(false)
    expect(isSafeHttpUrl('vbscript:msgbox(1)')).toBe(false)
    expect(isSafeHttpUrl('not a url')).toBe(false)
    expect(isSafeHttpUrl('')).toBe(false)
    expect(sanitizeHttpUrl('javascript:alert(1)')).toBeNull()
  })
})
