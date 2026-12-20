#!/usr/bin/env node
/**
 * compare.mjs: pixel comparison of reference and candidate screenshots.
 * Accepts two images or two inspect output directories (paired by width).
 * Comparison happens in a local headless browser canvas served from loopback.
 */
import http from 'node:http'
import path from 'node:path'
import { access, readFile, stat, writeFile, mkdir } from 'node:fs/promises'
import { constants } from 'node:fs'
import { parseOptions, intOption, UsageError, fail } from './lib/cli.mjs'
import {
  writeJson, writeFileAtomic, prepareOutDir, slugify, basenameNoExt, safeJoin,
} from './lib/files.mjs'
import { startBrowser } from './lib/browser.mjs'
import { Page } from './lib/page.mjs'

const HELP = `Usage: node scripts/compare.mjs <reference> <candidate> [options]

Compares two screenshots, or two directories created by inspect.mjs (pairing
views by width). It reports changed-pixel ratio, mean channel delta, the change
bounding box, row-band drift, size differences, and writes diff and side-by-side
images. Visual similarity is evidence, not a pass/fail verdict on design.

Options:
  --out <dir>        Output directory (default: .design/review/<label>-<time>)
  --label <name>     Label for reports and default directory
  --mode <mode>      For inspect directories: full (default) or viewport
  --tolerance <n>    Per-channel difference ignored, 0-255 (default 12)
  --max-diff <r>     Exit 2 when any changed-pixel ratio exceeds r (0-1)
  --browser <path>   Browser executable (or set DESIGN_CRAFT_BROWSER)
  --no-sandbox       Pass --no-sandbox to Chrome (containers/root only)
  --deadline <sec>   Overall time budget (default 120)
  --json             Print a JSON summary instead of text
  --help             Show this help

Outputs: compare.json, compare.md, diffs/<name>.png, pairs/<name>.png
Exit codes: 0 compared, 2 --max-diff exceeded, 1 failure.
`

const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp'])

async function exists(file) {
  try { await access(file, constants.R_OK); return true } catch { return false }
}

async function isDirectory(target) {
  try { return (await stat(target)).isDirectory() } catch { return false }
}

async function pairsFromImageFiles(a, b) {
  const extA = path.extname(a).toLowerCase()
  const extB = path.extname(b).toLowerCase()
  if (!IMAGE_EXTENSIONS.has(extA) || !IMAGE_EXTENSIONS.has(extB)) {
    throw new UsageError('Image inputs must be PNG, JPEG, or WebP files.')
  }
  if (!(await exists(a))) throw new UsageError(`Reference image not found: ${a}`)
  if (!(await exists(b))) throw new UsageError(`Candidate image not found: ${b}`)
  return [{ name: 'image', reference: path.resolve(a), candidate: path.resolve(b), width: null }]
}

async function readInspectReport(dir) {
  const file = path.join(dir, 'report.json')
  let report
  try { report = JSON.parse(await readFile(file, 'utf8')) } catch {
    throw new UsageError(`Not an inspect output directory (missing or unreadable report.json): ${dir}`)
  }
  if (!Array.isArray(report?.views)) throw new UsageError(`Unrecognized inspect report: ${dir}`)
  return report
}

async function pairsFromInspectDirs(a, b, mode) {
  const reportA = await readInspectReport(a)
  const reportB = await readInspectReport(b)
  const warnings = []
  const pairs = []
  const candidateByWidth = new Map(reportB.views.map((view) => [view.width, view]))
  for (const viewA of reportA.views) {
    const viewB = candidateByWidth.get(viewA.width)
    if (!viewB) {
      warnings.push(`No candidate view at ${viewA.width}px; skipped.`)
      continue
    }
    let fileA = mode === 'full' ? viewA.screenshots?.full : viewA.screenshots?.viewport
    let fileB = mode === 'full' ? viewB.screenshots?.full : viewB.screenshots?.viewport
    if (mode === 'full' && (!fileA || !fileB)) {
      warnings.push(`${viewA.width}px: full-page screenshot unavailable; comparing viewport screenshots instead.`)
      fileA = viewA.screenshots?.viewport
      fileB = viewB.screenshots?.viewport
    }
    if (!fileA || !fileB) {
      warnings.push(`${viewA.width}px: screenshot missing; skipped.`)
      continue
    }
    const ref = safeJoin(a, fileA)
    const cand = safeJoin(b, fileB)
    if (!(await exists(ref)) || !(await exists(cand))) {
      warnings.push(`${viewA.width}px: screenshot file missing; skipped.`)
      continue
    }
    pairs.push({ name: `width-${viewA.width}`, reference: ref, candidate: cand, width: viewA.width })
  }
  if (pairs.length === 0) throw new UsageError('No matching views were found to compare.')
  return { pairs, warnings }
}

/**
 * Runs in the comparison page. Decodes both images, compares overlapping
 * pixels, and produces diff + side-by-side PNG data URLs.
 */
async function compareInPage(tolerance) {
  const load = (id) => {
    const img = document.getElementById(id)
    if (!img.complete || !img.naturalWidth) return Promise.reject(new Error(`Image ${id} did not load.`))
    return Promise.resolve(img)
  }
  const [a, b] = await Promise.all([load('ref'), load('cand')])
  const w1 = a.naturalWidth, h1 = a.naturalHeight
  const w2 = b.naturalWidth, h2 = b.naturalHeight
  const W = Math.min(w1, w2), H = Math.min(h1, h2)
  const canvasA = document.createElement('canvas')
  canvasA.width = w1; canvasA.height = h1
  const ctxA = canvasA.getContext('2d', { willReadFrequently: true })
  ctxA.drawImage(a, 0, 0)
  const canvasB = document.createElement('canvas')
  canvasB.width = w2; canvasB.height = h2
  const ctxB = canvasB.getContext('2d', { willReadFrequently: true })
  ctxB.drawImage(b, 0, 0)
  const dataA = ctxA.getImageData(0, 0, W, H).data
  const dataB = ctxB.getImageData(0, 0, W, H).data

  const BAND_COUNT = 16
  const bandTotals = new Array(BAND_COUNT).fill(0)
  const bandChanged = new Array(BAND_COUNT).fill(0)
  let changed = 0
  let deltaSum = 0
  let minX = W, minY = H, maxX = -1, maxY = -1
  const diff = new ImageData(W, H)
  for (let y = 0; y < H; y += 1) {
    const band = Math.min(BAND_COUNT - 1, Math.floor((y / H) * BAND_COUNT))
    for (let x = 0; x < W; x += 1) {
      const i = (y * W + x) * 4
      const dr = Math.abs(dataA[i] - dataB[i])
      const dg = Math.abs(dataA[i + 1] - dataB[i + 1])
      const db = Math.abs(dataA[i + 2] - dataB[i + 2])
      const delta = Math.max(dr, dg, db)
      deltaSum += (dr + dg + db) / 3
      bandTotals[band] += 1
      const isChanged = delta > tolerance
      if (isChanged) {
        changed += 1
        bandChanged[band] += 1
        if (x < minX) minX = x
        if (y < minY) minY = y
        if (x > maxX) maxX = x
        if (y > maxY) maxY = y
        diff.data[i] = 255
        diff.data[i + 1] = 55
        diff.data[i + 2] = 95
        diff.data[i + 3] = 255
      } else {
        const gray = Math.round(255 - (255 - ((dataA[i] + dataA[i + 1] + dataA[i + 2]) / 3)) * 0.35)
        diff.data[i] = gray
        diff.data[i + 1] = gray
        diff.data[i + 2] = gray
        diff.data[i + 3] = 255
      }
    }
  }
  const canvasDiff = document.createElement('canvas')
  canvasDiff.width = W; canvasDiff.height = H
  canvasDiff.getContext('2d').putImageData(diff, 0, 0)

  const gap = 12
  const canvasPair = document.createElement('canvas')
  canvasPair.width = w1 + gap + w2
  canvasPair.height = Math.max(h1, h2)
  const pairCtx = canvasPair.getContext('2d')
  pairCtx.fillStyle = '#ffffff'
  pairCtx.fillRect(0, 0, canvasPair.width, canvasPair.height)
  pairCtx.drawImage(a, 0, 0)
  pairCtx.drawImage(b, w1 + gap, 0)

  const compared = W * H
  const bands = []
  for (let i = 0; i < BAND_COUNT; i += 1) {
    bands.push(bandTotals[i] ? +(bandChanged[i] / bandTotals[i]).toFixed(4) : 0)
  }
  return {
    reference: { width: w1, height: h1 },
    candidate: { width: w2, height: h2 },
    widthDelta: w1 - w2,
    heightDelta: h1 - h2,
    overlapWidth: W,
    overlapHeight: H,
    comparedPixels: compared,
    changedPixels: changed,
    changedRatio: compared ? changed / compared : 0,
    meanChannelDelta: compared ? deltaSum / compared : 0,
    boundingBox: changed ? { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 } : null,
    bands,
    diffPng: canvasDiff.toDataURL('image/png'),
    pairPng: canvasPair.toDataURL('image/png'),
  }
}

function dataUrlBuffer(dataUrl) {
  const comma = dataUrl.indexOf(',')
  if (comma === -1) throw new Error('Invalid image data URL.')
  return Buffer.from(dataUrl.slice(comma + 1), 'base64')
}

function renderMarkdown(report) {
  const lines = ['# Screenshot comparison', '']
  lines.push(`- Reference: ${report.inputs.reference}`)
  lines.push(`- Candidate: ${report.inputs.candidate}`)
  lines.push(`- Mode: ${report.mode}; tolerance: ${report.tolerance}/255; generated: ${report.generatedAt}`)
  lines.push('')
  lines.push('| Pair | Changed pixels | Mean channel delta | Size difference (W×H) | Diff image | Side-by-side |')
  lines.push('| --- | ---: | ---: | --- | --- | --- |')
  for (const pair of report.pairs) {
    lines.push(`| ${pair.name} | ${(pair.changedRatio * 100).toFixed(3)}% | ${pair.meanChannelDelta.toFixed(2)} | ${pair.widthDelta}×${pair.heightDelta} | ${pair.diffImage} | ${pair.pairImage} |`)
  }
  lines.push('')
  lines.push('Pixel ratios are a signal, not proof: anti-aliasing, font rasterization, scroll position, animations, late assets, and image compression all change them. Compare matching sizes and states, and look at the side-by-side images.')
  if (report.warnings.length) {
    lines.push('', '## Warnings')
    for (const warning of report.warnings) lines.push(`- ${warning}`)
  }
  return `${lines.join('\n')}\n`
}

async function main() {
  const { options, positionals } = parseOptions(process.argv.slice(2), {
    flags: ['json', 'no-sandbox'],
    values: ['out', 'label', 'mode', 'tolerance', 'max-diff', 'browser', 'deadline'],
  })
  if (options.help) {
    process.stdout.write(HELP)
    return
  }
  if (positionals.length !== 2) throw new UsageError('Name a reference and a candidate (images or inspect directories). Try --help.')
  const [a, b] = positionals.map((value) => path.resolve(value))
  if (!(await exists(a))) throw new UsageError(`Reference not found: ${positionals[0]}`)
  if (!(await exists(b))) throw new UsageError(`Candidate not found: ${positionals[1]}`)
  const mode = options.mode ?? 'full'
  if (mode !== 'full' && mode !== 'viewport') throw new UsageError('--mode must be "full" or "viewport".')
  const tolerance = intOption(options.tolerance, '--tolerance', { fallback: 12, min: 0, max: 255 })
  let maxDiff = null
  if (options.maxDiff !== undefined) {
    maxDiff = Number(options.maxDiff)
    if (!Number.isFinite(maxDiff) || maxDiff < 0 || maxDiff > 1) throw new UsageError('--max-diff must be a number between 0 and 1.')
  }
  const deadlineSec = intOption(options.deadline, '--deadline', { fallback: 120, min: 10, max: 600 })

  const dirA = await isDirectory(a)
  const dirB = await isDirectory(b)
  let pairs, warnings = []
  if (dirA && dirB) {
    ({ pairs, warnings } = await pairsFromInspectDirs(a, b, mode))
  } else if (!dirA && !dirB) {
    pairs = await pairsFromImageFiles(a, b)
  } else {
    throw new UsageError('Both inputs must be image files or both must be inspect output directories.')
  }

  const label = slugify(options.label ?? basenameNoExt(path.basename(b)))
  const cwd = process.cwd()
  const { dir: outDir } = await prepareOutDir({ out: options.out, cwd, kind: 'review', label })
  await mkdir(path.join(outDir, 'diffs'), { recursive: true })
  await mkdir(path.join(outDir, 'pairs'), { recursive: true })

  const report = {
    schemaVersion: 1,
    generator: 'dsh-design-craft compare',
    generatedAt: new Date().toISOString(),
    label,
    mode: dirA ? mode : 'image',
    tolerance,
    maxDiff,
    inputs: { reference: a, candidate: b },
    pairs: [],
    warnings,
  }

  // Serve the two images to the comparison page from loopback only.
  let assets = new Map()
  const server = http.createServer(async (request, response) => {
    try {
      const pathname = new URL(request.url ?? '/', 'http://127.0.0.1').pathname
      if (pathname === '/') {
        response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' })
        response.end(`<!doctype html><html><body><img id="ref" src="/ref.png" alt=""><img id="cand" src="/cand.png" alt=""></body></html>`)
        return
      }
      const entry = assets.get(pathname)
      if (!entry) { response.writeHead(404); response.end(); return }
      response.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store', 'Content-Length': entry.length })
      response.end(entry)
    } catch {
      response.writeHead(500); response.end()
    }
  })
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
  const port = server.address().port
  let browser = null
  let page = null
  let timer = null
  try {
    browser = startBrowser({ exe: options.browser, cwd, noSandbox: Boolean(options.noSandbox) })
    timer = setTimeout(() => {
      process.stderr.write(`compare: deadline of ${deadlineSec}s exceeded\n`)
      try { browser?.kill() } catch { /* exiting */ }
      process.exit(1)
    }, deadlineSec * 1000)
    timer.unref?.()
    await browser.ready
    page = await Page.open(browser)
    await page.setViewport({ width: 1200, height: 800, scale: 1, mobile: false })

    for (const pair of pairs) {
      const refBytes = await readFile(pair.reference)
      const candBytes = await readFile(pair.candidate)
      assets = new Map([['/ref.png', refBytes], ['/cand.png', candBytes]])
      await page.navigate(`http://127.0.0.1:${port}/`, { timeoutMs: 20_000, idleTimeoutMs: 500, waitMs: 100 })
      const result = await page.evaluate(compareInPage, tolerance)
      const safeName = pair.name.replace(/[^a-z0-9-]+/gi, '-')
      const diffPath = path.join(outDir, 'diffs', `${safeName}.png`)
      const pairPath = path.join(outDir, 'pairs', `${safeName}.png`)
      await writeFile(diffPath, dataUrlBuffer(result.diffPng))
      await writeFile(pairPath, dataUrlBuffer(result.pairPng))
      const entry = {
        name: pair.name,
        width: pair.width ?? null,
        referencePath: pair.reference,
        candidatePath: pair.candidate,
        reference: result.reference,
        candidate: result.candidate,
        widthDelta: result.widthDelta,
        heightDelta: result.heightDelta,
        overlapWidth: result.overlapWidth,
        overlapHeight: result.overlapHeight,
        comparedPixels: result.comparedPixels,
        changedPixels: result.changedPixels,
        changedRatio: result.changedRatio,
        meanChannelDelta: result.meanChannelDelta,
        boundingBox: result.boundingBox,
        bands: result.bands,
        diffImage: `diffs/${safeName}.png`,
        pairImage: `pairs/${safeName}.png`,
        maxDiffBreached: maxDiff !== null && result.changedRatio > maxDiff,
      }
      report.pairs.push(entry)
    }
  } finally {
    if (timer) clearTimeout(timer)
    if (page) await page.close().catch(() => {})
    if (browser) { try { await browser.close() } catch { try { browser.kill() } catch { /* gone */ } } }
    await new Promise((resolve) => server.close(() => resolve()))
  }

  if (report.pairs.length !== pairs.length) {
    throw new Error(`Compared ${report.pairs.length} of ${pairs.length} pairs.`)
  }
  for (const pair of report.pairs) {
    if (pair.widthDelta !== 0 || pair.heightDelta !== 0) {
      report.warnings.push(`${pair.name}: image dimensions differ (width delta ${pair.widthDelta}, height delta ${pair.heightDelta}); only the overlapping area was compared.`)
    }
  }
  const breached = report.pairs.some((pair) => pair.maxDiffBreached)
  report.maxDiffBreached = breached
  await writeJson(path.join(outDir, 'compare.json'), report)
  await writeFileAtomic(path.join(outDir, 'compare.md'), renderMarkdown(report))

  if (options.json) {
    process.stdout.write(`${JSON.stringify({
      ok: !breached,
      report: path.join(outDir, 'compare.json'),
      pairs: report.pairs.map((pair) => ({
        name: pair.name,
        changedRatio: pair.changedRatio,
        meanChannelDelta: pair.meanChannelDelta,
        widthDelta: pair.widthDelta,
        heightDelta: pair.heightDelta,
        boundingBox: pair.boundingBox,
        diffImage: pair.diffImage,
        pairImage: pair.pairImage,
        maxDiffBreached: pair.maxDiffBreached,
      })),
      warnings: report.warnings,
    }, null, 2)}\n`)
  } else {
    const lines = [`compare: ${report.pairs.length} pair${report.pairs.length === 1 ? '' : 's'} compared`]
    lines.push(`report: ${path.join(outDir, 'compare.json')}`)
    for (const pair of report.pairs) {
      lines.push(`- ${pair.name}: ${(pair.changedRatio * 100).toFixed(3)}% changed, mean delta ${pair.meanChannelDelta.toFixed(2)}, size delta ${pair.widthDelta}×${pair.heightDelta}${pair.maxDiffBreached ? ' [OVER MAX-DIFF]' : ''}`)
      lines.push(`  diff: ${path.join(outDir, pair.diffImage)}; pair: ${path.join(outDir, pair.pairImage)}`)
    }
    for (const warning of report.warnings) lines.push(`warning: ${warning}`)
    process.stdout.write(`${lines.join('\n')}\n`)
  }
  process.exitCode = breached ? 2 : 0
}

main().catch((error) => fail(error, 'design-craft compare'))
