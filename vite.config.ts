import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    // Phase 2B (§8.4): we author the service worker (src/sw.ts) — this
    // plugin's job is narrowly the precache manifest (content-hashed build
    // assets, injected via self.__WB_MANIFEST) and the install/activate/
    // update lifecycle, which is exactly the part that's dangerous to hand-
    // roll for a P0 requirement (a versioning bug either strands the app on
    // a stale bundle or blows the 50MB cache budget with orphaned caches).
    // `manifest: false` — public/manifest.json (already correct, already
    // linked from index.html) stays authoritative; this plugin doesn't own
    // it. `injectRegister: false` — registration is explicit in
    // src/lib/offline/register-sw.ts via `virtual:pwa-register`, not
    // auto-injected, so registration timing is easy to reason about
    // alongside the beforeinstallprompt capture that has to happen just as
    // early.
    VitePWA({
      strategies: 'injectManifest',
      srcDir: 'src',
      filename: 'sw.ts',
      manifest: false,
      injectRegister: false,
      injectManifest: {
        // Full-res/card images and the 232-recipe library are deliberately
        // NOT precached (§8.4's "not cached" column) — only thumb-variant
        // images ever enter the cache, and only for planned recipes, via
        // src/lib/offline/images.ts at runtime. Nothing under /images/ or
        // /api/ belongs in the build-time precache manifest.
        //
        // `json` is here for exactly one file: `manifest.json`. Without it
        // the web app manifest is the only asset in the app with no cached
        // fallback, and `not_found_handling: "single-page-application"`
        // (wrangler.jsonc) makes its failure mode invisible — a miss returns
        // index.html with a **200 and `text/html`**, which Safari silently
        // discards as an unparseable manifest rather than reporting a 404.
        // A manifest that fails to parse is a PWA that falls out of
        // standalone mode, which is exactly the regression this fixes.
        globPatterns: ['**/*.{js,css,html,svg,png,woff2,json}'],
      },
      devOptions: {
        // Lets the Browser-pane verification pass exercise the real SW
        // (not just the production build) — `wrangler dev`/`vite build`
        // preview is still what deploy uses; this only affects `vite dev`.
        enabled: true,
        type: 'module',
      },
    }),
  ],
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: './src/test-setup.ts',
    // `.claude/worktrees/` holds detached-HEAD git worktrees from earlier
    // agent sessions. They are gitignored (.git/info/exclude), so they never
    // reach a commit — but vitest's default excludes only cover
    // node_modules/dist, so it was collecting a STALE SECOND COPY of many
    // test files from old commits and counting them in the totals. Those
    // copies pass against their own old code, which makes the inflated
    // number look harmless while actually reporting on code that is not
    // what is about to ship. Excluded so the suite only ever describes the
    // working tree.
    exclude: ['**/node_modules/**', '**/dist/**', '**/.claude/worktrees/**'],
  },
})
