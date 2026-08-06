import { describe, expect, it } from 'vitest'
import { isExcludedTable } from './backup'

// This is the exact bug that broke the real remote backup (§8.5): local
// D1 emulation never has Cloudflare's internal `_cf_*` tables, so
// nothing caught it until this ran against the real database
// ("access to _cf_KV.key is prohibited: SQLITE_AUTH"). Locking the fix
// down directly rather than only proving it by re-triggering the real
// backup, which the next dependency change won't re-run for free.

describe('isExcludedTable', () => {
  it('excludes known Cloudflare-internal tables by exact name', () => {
    expect(isExcludedTable('d1_migrations')).toBe(true)
    expect(isExcludedTable('_cf_METADATA')).toBe(true)
    expect(isExcludedTable('sqlite_sequence')).toBe(true)
  })

  it('excludes any table in the _cf_ namespace, not just the ones seen so far', () => {
    // _cf_KV is the real one that broke the remote backup — confirmed by
    // hitting it against actual remote D1, not simulated here.
    expect(isExcludedTable('_cf_KV')).toBe(true)
    expect(isExcludedTable('_cf_SOME_FUTURE_TABLE')).toBe(true)
  })

  it('does not exclude real application tables', () => {
    expect(isExcludedTable('recipes')).toBe(false)
    expect(isExcludedTable('ingredients')).toBe(false)
    expect(isExcludedTable('users')).toBe(false)
  })
})
