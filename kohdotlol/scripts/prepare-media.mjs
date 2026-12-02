#!/usr/bin/env node
/**
 * prepare-media: turn media-src/infinite-flow-32s.mp4 into the web assets that
 * src/flow/config/timeline.ts imports.
 *
 *   node scripts/prepare-media.mjs            build what is missing or stale
 *   node scripts/prepare-media.mjs --force    rebuild everything
 *   node scripts/prepare-media.mjs --only=posters,audio   (video720, video540, posters, audio, sheet)
 *
 * An output is skipped when it is newer than the source film and this script
 * (and, for posters, timeline.ts). Needs ffmpeg and ffprobe on PATH (or set
 * FFMPEG / FFPROBE).
 *
 * Poster times are read from timeline.ts so the film's timestamps live in one
 * place: each poster is the frame its rest state shows first (the hold frame
 * for `idle.mode: 'hold'`, the loop start for `idle.mode: 'loop'`).
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const SCRIPT = fileURLToPath(import.meta.url)
const ROOT = join(dirname(SCRIPT), '..')
const SRC = join(ROOT, 'media-src/infinite-flow-32s.mp4')
const TIMELINE = join(ROOT, 'src/flow/config/timeline.ts')
const OUT = join(ROOT, 'src/flow/media')
const FFMPEG = process.env.FFMPEG || 'ffmpeg'
const FFPROBE = process.env.FFPROBE || 'ffprobe'
const FPS = 24

const args = process.argv.slice(2)
const force = args.includes('--force')
const onlyArg = args.find((a) => a.startsWith('--only='))
const only = onlyArg ? new Set(onlyArg.slice(7).split(',')) : null
const wanted = (job) => !only || only.has(job)

/* ---------------------------------------------------------------- video --- */
// The engine seeks constantly and plays ranges at 0.4x-3.4x, so every 12th
// frame (0.5 s) is a keyframe, GOPs are closed and scene-cut keyframes are off:
// a seek never decodes more than 11 frames. CRF chosen by measuring SSIM/PSNR
// against the source over a CRF ladder (see the media report).
const X264_COMMON = [
  '-c:v', 'libx264', '-preset', 'slow', '-profile:v', 'high', '-pix_fmt', 'yuv420p',
  '-g', '12', '-keyint_min', '12', '-sc_threshold', '0', '-x264-params', 'open-gop=0',
  // Keep the source's colour tags so browsers convert it the same way.
  '-color_primaries', 'bt709', '-color_trc', 'iec61966-2-1', '-colorspace', 'smpte170m', '-color_range', 'tv',
  '-an', '-sn', '-dn', '-map_metadata', '-1', '-movflags', '+faststart',
]
const VIDEOS = [
  { job: 'video720', file: 'flow-720.mp4', crf: 21, vf: null },
  { job: 'video540', file: 'flow-540.mp4', crf: 24, vf: 'scale=960:540:flags=lanczos' },
]

/* ---------------------------------------------------------------- audio --- */
// Cut points come from the audio analysis in the media report. The film's
// track is a scored drone, not field recording: a held C (~262 Hz) with low
// whooshes on every camera move. The whooshes sit below ~120 Hz, so a 4-pole
// high-pass at 140 Hz removes them and leaves the drone. Stretches with a
// different note, a hit, the ring shimmer or the bird chirps are left out.
const AUDIO = [
  {
    job: 'audio',
    file: 'audio/water-loop.m4a',
    // dynaudnorm with a ~4 s window takes the edge off the score's slow swell
    // (about 7 dB peak to trough over the loop remains: one slow breath).
    filters: 'highpass=f=140,highpass=f=140,lowpass=f=12000,dynaudnorm=f=200:g=21:m=3:p=0.95:r=0.06',
    // 3.2-7.4: the waterworks, held C. 15.0-23.95: courtyard to still pool, same C.
    parts: [[3.2, 7.4], [15.0, 23.95]],
    join: 0.8, // crossfade between parts
    seam: 0.8, // crossfade of the tail into the head
  },
  {
    job: 'audio',
    file: 'audio/garden-loop.m4a',
    // A ~1 s dynaudnorm window flattens the stretch's own 2 s swell, which would
    // otherwise pulse once per tile.
    filters: 'highpass=f=90,lowpass=f=12000,dynaudnorm=f=100:g=9:m=10:p=0.95:r=0.06',
    // 29.05-31.25 is the only stretch of the garden with no event in it (after
    // the bird chirps at 28.6-28.9, before the closing swell from 31.3). It is
    // 2.2 s, so it is tiled with crossfades to reach a usable length.
    parts: Array.from({ length: 5 }, () => [29.05, 31.25]),
    join: 0.5,
    seam: 0.5,
  },
]
const AUDIO_PEAK_DB = -6

/* ------------------------------------------------------------- helpers --- */
function run(cmd, argv, { capture = false } = {}) {
  const r = spawnSync(cmd, argv, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  if (r.error) throw new Error(`${cmd} could not start: ${r.error.message}`)
  if (r.status !== 0) {
    throw new Error(`${cmd} ${argv.join(' ')}\nexited ${r.status}\n${(r.stderr || '').slice(-3000)}`)
  }
  return capture ? `${r.stdout}${r.stderr}` : ''
}
const ffmpeg = (argv, opts) => run(FFMPEG, ['-hide_banner', '-nostdin', '-v', 'error', '-y', ...argv], opts)

function fresh(out, deps) {
  if (force || !existsSync(out)) return false
  const t = statSync(out).mtimeMs
  return deps.every((d) => statSync(d).mtimeMs < t)
}

/** Write to a temp name beside the target, then rename: no half-written outputs. */
function produce(out, deps, build) {
  const rel = relative(ROOT, out)
  if (fresh(out, deps)) {
    console.log(`skip   ${rel} (up to date)`)
    return
  }
  mkdirSync(dirname(out), { recursive: true })
  const dot = out.lastIndexOf('.')
  const tmp = `${out.slice(0, dot)}.tmp${out.slice(dot)}`
  const t0 = Date.now()
  try {
    build(tmp)
    renameSync(tmp, out)
  } finally {
    rmSync(tmp, { force: true })
  }
  console.log(`built  ${rel} ${(statSync(out).size / 1024).toFixed(0)} KB in ${((Date.now() - t0) / 1000).toFixed(1)} s`)
}

/** Poster name -> film time, read from timeline.ts. */
function posterTimes() {
  const src = readFileSync(TIMELINE, 'utf8')
  const imports = new Map() // posterCube -> cube
  for (const m of src.matchAll(/import\s+(\w+)\s+from\s+'\.\.\/media\/posters\/([\w-]+)\.webp\?url'/g)) {
    imports.set(m[1], m[2])
  }
  const times = new Map()
  // Each state is `ID: { ... id: 'ID', kind: 'rest' ... }` with no nested `{ ... {` deeper than one level.
  for (const m of src.matchAll(/\n\s{4}([A-Z_]+):\s*\{([\s\S]*?)\n\s{4}\},/g)) {
    const body = m[2]
    if (!/kind:\s*'rest'/.test(body)) continue
    const poster = body.match(/poster:\s*(\w+)/)?.[1]
    const name = poster && imports.get(poster)
    if (!name || times.has(name)) continue
    const hold = body.match(/mode:\s*'hold',\s*at:\s*([\d.]+)/)
    const start = body.match(/\bstart:\s*([\d.]+)/)
    const t = Number(hold ? hold[1] : start?.[1])
    if (!Number.isFinite(t)) throw new Error(`timeline.ts: no time for rest state ${m[1]}`)
    times.set(name, { t, state: m[1] })
  }
  for (const name of imports.values()) {
    if (!times.has(name)) throw new Error(`timeline.ts: poster ${name} is used by no rest state`)
  }
  return times
}

function probeDuration(file) {
  const out = run(FFPROBE, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { capture: true })
  return Number(out.trim())
}

/* ---------------------------------------------------------------- build --- */
if (!existsSync(SRC)) {
  console.error(`missing source film: ${relative(ROOT, SRC)}`)
  process.exit(1)
}
const base = [SRC, SCRIPT]

for (const v of VIDEOS) {
  if (!wanted(v.job)) continue
  produce(join(OUT, v.file), base, (tmp) => {
    ffmpeg(['-i', SRC, ...(v.vf ? ['-vf', v.vf] : []), ...X264_COMMON, '-crf', String(v.crf), tmp])
  })
}

if (wanted('posters')) {
  for (const [name, { t }] of posterTimes()) {
    // The frame a browser shows at currentTime = t is the one whose interval contains t.
    const frame = Math.floor(t * FPS + 1e-6)
    produce(join(OUT, `posters/${name}.webp`), [...base, TIMELINE], (tmp) => {
      // Search the quality down until the still is under ~120 KB (never below 70).
      // q90 measures SSIM ~0.991 against the source frame, level with the video.
      for (let q = 90; ; q -= 4) {
        ffmpeg([
          '-i', SRC, '-vf', `select=eq(n\\,${frame}),scale=1280:-2:flags=lanczos`, '-frames:v', '1', '-fps_mode', 'passthrough',
          '-c:v', 'libwebp', '-preset', 'photo', '-quality', String(q), '-compression_level', '6', tmp,
        ])
        if (statSync(tmp).size <= 120 * 1024 || q <= 70) break
      }
    })
  }
}

if (wanted('audio')) {
  for (const a of AUDIO) {
    produce(join(OUT, a.file), base, (tmp) => {
      const tag = join(tmpdir(), `prepare-media-${process.pid}`)
      const filtered = `${tag}-filtered.wav`
      const joined = `${tag}-joined.wav`
      const work = `${tag}.wav`
      try {
        const n = a.parts.length
        const lens = a.parts.map(([s, e]) => e - s)
        const total = lens.reduce((x, y) => x + y, 0) - a.join * (n - 1)
        // Final loop length, snapped down to whole AAC frames (1024 samples) so the
        // encoder adds no end padding: decoders that ignore the edit list still
        // get a sample-exact loop once the 1024-sample priming is trimmed.
        const L = (Math.floor(((total - a.seam) * 48000) / 1024) * 1024) / 48000
        // Filter the whole track first so no filter starts cold at a cut.
        ffmpeg(['-i', SRC, '-vn', '-af', `aresample=48000,${a.filters}`, '-c:a', 'pcm_f32le', filtered])
        // One read of the filtered file per part (asplit would buffer the whole stream).
        const g = a.parts.map(([s, e], i) => `[${i}:a]atrim=start=${s}:end=${e},asetpts=N/SR/TB[p${i}]`)
        let cur = 'p0'
        for (let i = 1; i < n; i++) {
          g.push(`[${cur}][p${i}]acrossfade=d=${a.join}:c1=qsin:c2=qsin[j${i}]`)
          cur = `j${i}`
        }
        const inputs = a.parts.flatMap(() => ['-i', filtered])
        ffmpeg([...inputs, '-filter_complex', g.join(';'), '-map', `[${cur}]`, '-c:a', 'pcm_f32le', joined])
        // Seamless seam: the tail [L, L+X] fades out over the head [0, X] fading in,
        // so the last sample of the body runs straight into the first sample of the loop.
        // Three reads of the joined file (asplit here would buffer the whole stream).
        // Everything in samples, so the result is exactly Ls samples long.
        const X = Math.round(a.seam * 48000)
        const Ls = Math.round(L * 48000)
        const seam = [
          `[0:a]atrim=start_sample=0:end_sample=${X},asetpts=N/SR/TB,afade=t=in:ss=0:ns=${X}:curve=qsin[head]`,
          `[1:a]atrim=start_sample=${Ls}:end_sample=${Ls + X},asetpts=N/SR/TB,afade=t=out:ss=0:ns=${X}:curve=qsin[tail]`,
          `[2:a]atrim=start_sample=${X}:end_sample=${Ls},asetpts=N/SR/TB[body]`,
          `[head][tail]amix=inputs=2:normalize=0:duration=longest[seam]`,
          `[seam][body]concat=n=2:v=0:a=1[out]`,
        ]
        ffmpeg(['-i', joined, '-i', joined, '-i', joined, '-filter_complex', seam.join(';'), '-map', '[out]', '-c:a', 'pcm_f32le', work])
        // astats prints at info level, so this one call does not go through ffmpeg() (-v error).
        const stats = run(FFMPEG, ['-hide_banner', '-nostdin', '-i', work, '-af', 'astats=measure_perchannel=none', '-f', 'null', '-'], { capture: true })
        const peak = Number(stats.match(/Peak level dB:\s*(-?[\d.]+)/)?.[1])
        if (!Number.isFinite(peak)) throw new Error(`could not read the peak of ${a.file}`)
        const gain = AUDIO_PEAK_DB - peak
        ffmpeg([
          '-i', work, '-af', `volume=${gain.toFixed(2)}dB`, '-c:a', 'aac', '-b:a', '96k', '-ar', '48000',
          '-map_metadata', '-1', '-movflags', '+faststart', tmp,
        ])
        const d = probeDuration(tmp)
        console.log(`       ${a.file}: loop ${L.toFixed(3)} s (container ${d.toFixed(3)} s), source peak ${peak.toFixed(1)} dB, gain ${gain.toFixed(1)} dB`)
      } finally {
        for (const f of [filtered, joined, work]) rmSync(f, { force: true })
      }
    })
  }
}

if (wanted('sheet')) {
  produce(join(ROOT, 'media-src/contact-sheet.jpg'), base, (tmp) => {
    const font = '/usr/share/fonts/truetype/dejavu/DejaVuSansMono-Bold.ttf'
    const text = existsSync(font) ? `fontfile=${font}:` : ''
    ffmpeg([
      '-i', SRC, '-vf',
      `fps=2:round=down,scale=320:180,drawtext=${text}text='%{pts\\:hms}':x=6:y=6:fontsize=16:fontcolor=white:box=1:boxcolor=black@0.6:boxborderw=3,tile=8x8:padding=4:margin=4:color=0x111111`,
      '-frames:v', '1', '-q:v', '3', tmp,
    ])
  })
}
