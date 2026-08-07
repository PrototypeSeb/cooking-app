import '@testing-library/jest-dom/vitest'
// jsdom has no native IndexedDB — Phase 2B's offline queue/cache tests
// (src/lib/offline/*.test.ts) need it. Test-only; no runtime footprint.
import 'fake-indexeddb/auto'
