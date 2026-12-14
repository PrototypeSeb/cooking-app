/**
 * Safe HTTP(S) URL guard shared by Worker write/import paths and client links
 * (e.g., RecipeDetail's `Source:` anchor) to prevent stored XSS via
 * `javascript:`, `data:`, or `vbscript:` URIs.
 */
export function isSafeHttpUrl(raw: string | null | undefined): boolean {
  if (typeof raw !== 'string') return false
  const trimmed = raw.trim()
  if (trimmed.length === 0) return false
  try {
    const parsed = new URL(trimmed)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:'
  } catch {
    return false
  }
}

export function sanitizeHttpUrl(raw: string | null | undefined): string | null {
  if (!isSafeHttpUrl(raw)) return null
  return raw!.trim()
}
