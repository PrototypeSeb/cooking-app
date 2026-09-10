/**
 * App icons, generated from one master.
 *
 * `assets/app-icon-1024.png` is the source of truth — a 1024x1024, fully
 * opaque, full-bleed square. Everything under `public/icons/` is derived
 * and should never be edited by hand; re-run `npm run icons:build` instead.
 *
 * Four things here are deliberate and easy to get wrong:
 *
 * 1. **No transparency, ever.** iOS composites black behind an alpha
 *    channel on the home screen, so a logo with a transparent background
 *    arrives as a logo on a black tile. The master is already opaque and
 *    every output is flattened onto the master's own background colour to
 *    keep it that way.
 *
 * 2. **Corners are never pre-rounded and no shadow is baked in.** iOS and
 *    Android both apply their own mask. Rounding it here means a rounded
 *    tile inside a rounded mask, which reads as a mistake.
 *
 * 3. **The maskable variant is scaled, the others are not.** Android crops
 *    icons to a circle, squircle or teardrop depending on the launcher, and
 *    the spec's safe zone is the centre 80% — a circle of radius 40% of the
 *    width. Measured against this master, the artwork reaches 43.4%, so it
 *    would lose its outer edge on a circular launcher. `MASKABLE_SCALE`
 *    shrinks the whole master to fit that circle and pads the difference
 *    with the background colour, which is seamless because the master is
 *    full-bleed in that colour anyway. Re-measure if the master changes;
 *    the number is not a guess but it is specific to this artwork.
 *
 * 4. **The favicon is PNG, not SVG.** The old `public/favicon.svg` was a
 *    purple lightning bolt left over from a template and had nothing to do
 *    with this app. A PNG traced from the master is honest; a hand-faked
 *    SVG of a raster logo would not be.
 */
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import sharp, { type Sharp } from 'sharp'

const MASTER = 'assets/app-icon-1024.png'
const OUT_DIR = 'public/icons'

/**
 * Fraction of the canvas the artwork may occupy in the maskable variant.
 * The safe zone is a circle of radius 40% of the width; this master's
 * artwork reaches 43.4%, so 40/43.4 ≈ 0.922 with a little margin.
 */
const MASKABLE_SCALE = 0.92

interface Target {
  file: string
  size: number
  /** Shrink the artwork and pad, rather than filling the frame. */
  maskable?: boolean
}

const TARGETS: Target[] = [
  { file: 'icon-512.png', size: 512 },
  { file: 'icon-192.png', size: 192 },
  { file: 'icon-512-maskable.png', size: 512, maskable: true },
  // 180 is what iOS asks for; it downsamples from there for smaller slots.
  { file: 'apple-touch-icon.png', size: 180 },
  { file: 'favicon-32.png', size: 32 },
  { file: 'favicon-16.png', size: 16 },
]

/** The master's own corner pixel — read, not hardcoded, so a new master
 * with a different ground colour pads correctly without a code edit. */
async function backgroundColor(): Promise<{ r: number; g: number; b: number }> {
  const raw = await sharp(MASTER).extract({ left: 0, top: 0, width: 1, height: 1 }).raw().toBuffer()
  return { r: raw[0], g: raw[1], b: raw[2] }
}

async function main(): Promise<void> {
  const meta = await sharp(MASTER).metadata()
  if (meta.width !== meta.height) throw new Error(`${MASTER} must be square, got ${meta.width}x${meta.height}`)
  if ((meta.width ?? 0) < 512) throw new Error(`${MASTER} must be at least 512px, got ${meta.width}`)

  const bg = await backgroundColor()
  await mkdir(OUT_DIR, { recursive: true })

  for (const target of TARGETS) {
    let img: Sharp
    if (target.maskable) {
      const inner = Math.round(target.size * MASKABLE_SCALE)
      const pad = Math.round((target.size - inner) / 2)
      const scaled = await sharp(MASTER).resize(inner, inner, { fit: 'fill' }).toBuffer()
      img = sharp({
        create: { width: target.size, height: target.size, channels: 3, background: bg },
      }).composite([{ input: scaled, top: pad, left: pad }])
    } else {
      img = sharp(MASTER).resize(target.size, target.size, { fit: 'fill' })
    }

    // `flatten` composites any alpha onto the background; `removeAlpha` is
    // what actually drops the channel — `composite` reintroduces one even
    // when the base was created with `channels: 3`, and a PNG that merely
    // *looks* opaque still carries the channel iOS reacts to.
    const buf = await img.flatten({ background: bg }).removeAlpha().png({ compressionLevel: 9 }).toBuffer()
    const out = path.join(OUT_DIR, target.file)
    await writeFile(out, buf)

    const check = await sharp(buf).metadata()
    if (check.hasAlpha) throw new Error(`${target.file} has an alpha channel — iOS will composite it onto black`)
    console.log(`  ${target.file.padEnd(24)} ${check.width}x${check.height}  ${(buf.length / 1024).toFixed(1)}KB`)
  }

  console.log(`\n✅ ${TARGETS.length} icons written to ${OUT_DIR}/ from ${MASTER}`)
  console.log('   Background padded with', `rgb(${bg.r}, ${bg.g}, ${bg.b})`)
}

main().catch((err) => {
  console.error(`\n💥 icons failed: ${err.message}`)
  process.exitCode = 1
})
