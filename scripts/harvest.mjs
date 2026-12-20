#!/usr/bin/env node
/**
 * harvest.mjs: capture the real images, fonts, and media a public page uses.
 * Runs a local headless browser, listens to its network stack, verifies bytes
 * by magic number, and writes a manifest. Never downloads scripts or HTML,
 * never sends cookies anywhere except the browser's own ephemeral session.
 */
import path from 'node:path'
import { mkdir, writeFile } from 'node:fs/promises'
import { parseOptions, intOption, UsageError, fail } from './lib/cli.mjs'
import {
  writeJson, writeFileAtomic, prepareOutDir, slugify, sanitizeFilename,
  sniffContent, sha256, toNavigableUrl,
} from './lib/files.mjs'
import { startBrowser } from './lib/browser.mjs'
import { Page, sleep } from './lib/page.mjs'

const HELP = `Usage: node scripts/harvest.mjs <url|file> --out <dir> [options]

Captures real images, fonts, and media referenced by a public page through a
local headless browser (lazy images, CSS backgrounds, srcset variants, and CDN
fonts included). Files are verified by magic bytes, deduplicated by SHA-256,
and listed in manifest.json. Font-face rules that can be read are rewritten
into fonts/fonts.css. Scripts, analytics, HTML, and CSS files are never saved.

Options:
  --out <dir>             Output directory (required)
  --types <list>          image,font,media subset (default: image,font,media)
  --max-asset-mb <n>      Per-asset size cap in MB (default 20)
  --max-total-mb <n>      Total saved size cap in MB (default 200)
  --no-scroll             Skip the scroll-through pass (lazy content may be missed)
  --label <name>          Label for the manifest
  --browser <path>        Browser executable (or set DESIGN_CRAFT_BROWSER)
  --no-sandbox            Pass --no-sandbox to Chrome (containers/root only)
  --deadline <sec>        Overall time budget (default 180)
  --json                  Print a JSON summary instead of text
  --help                  Show this help

Anything captured belongs to its original owner. Check licenses and terms,
and only redistribute assets you have the right to use.
Exit codes: 0 captured (some assets may be skipped, see manifest), 1 failure.
`

const TYPES = ['image', 'font', 'media']
const EXT_KIND = { '.png': 'image', '.jpg': 'image', '.jpeg': 'image', '.webp': 'image', '.avif': 'image', '.gif': 'image', '.svg': 'image', '.ico': 'image', '.woff': 'font', '.woff2': 'font', '.ttf': 'font', '.otf': 'font', '.mp4': 'media', '.webm': 'media', '.mp3': 'media', '.ogg': 'media', '.wav': 'media', '.m4a': 'media' }

function kindOf(type, mime) {
  const m = String(mime || '').toLowerCase()
  if (type === 'Image' || m.startsWith('image/')) return 'image'
  if (type === 'Font' || m.startsWith('font/') || m.includes('woff') || m.includes('trace') || m.includes('font')) return 'font'
  if (type === 'Media' || m.startsWith('video/') || m.startsWith('audio/')) return 'media'
  return null
}

function kindFromUrl(url) {
  try {
    const pathname = new URL(url).pathname.toLowerCase()
    for (const [ext, kind] of Object.entries(EXT_KIND)) if (pathname.endsWith(ext)) return kind
  } catch { /* data: or odd URL */ }
  if (url.startsWith('data:image/')) return 'image'
  if (url.startsWith('data:font/') || url.startsWith('data:application/font') || url.includes('woff') && url.startsWith('data:')) return 'font'
  return 'reference'
}

function safeHost(url) {
  try {
    const parsed = new URL(url)
    if (parsed.protocol === 'data:') return 'inline'
    return sanitizeFilename(parsed.hostname || 'local', 'local').toLowerCase()
  } catch {
    return 'inline'
  }
}

function baseNameFromUrl(url) {
  try {
    const parsed = new URL(url)
    if (parsed.protocol === 'data:') return 'inline'
    const base = path.posix.basename(parsed.pathname) || 'asset'
    return sanitizeFilename(decodeURIComponent(base), 'asset')
  } catch {
    return 'asset'
  }
}

function mimeFromDataUrl(url) {
  const match = /^data:([^;,]+)/i.exec(url)
  return match ? match[1].toLowerCase() : ''
}

function decodeDataUrl(url, maxBytes) {
  const comma = url.indexOf(',')
  if (comma === -1) return { error: 'malformed data URL' }
  const header = url.slice(5, comma)
  const payload = url.slice(comma + 1)
  try {
    const buffer = /;base64/i.test(header)
      ? Buffer.from(payload.replace(/\s+/g, ''), 'base64')
      : Buffer.from(decodeURIComponent(payload), 'utf8')
    if (buffer.length > maxBytes) return { error: `larger than ${maxBytes} bytes` }
    return { buffer, mime: /^([^;]+)/.exec(header)?.[1]?.toLowerCase() || '' }
  } catch (error) {
    return { error: `could not decode: ${error.message}` }
  }
}

/** Runs in the page: find inline data assets, CSS background URLs, and font-face rules. */
function collectPageAssets(maxDataChars) {
  const absolute = (raw) => {
    const value = String(raw ?? '').trim().replace(/^['"]|['"]$/g, '')
    if (!value) return ''
    try { return new URL(value, location.href).href } catch { return value }
  }
  const dataUrls = []
  const seenData = new Set()
  const addData = (raw) => {
    const value = String(raw ?? '')
    if (!value.startsWith('data:') || value.length > maxDataChars || seenData.has(value)) return
    seenData.add(value)
    if (dataUrls.length < 60) dataUrls.push(value)
  }
  const backgroundUrls = new Set()
  for (const img of Array.from(document.images)) {
    addData(img.currentSrc || img.src)
    if (img.srcset) for (const part of img.srcset.split(',')) addData(part.trim().split(/\s+/)[0])
  }
  for (const el of Array.from(document.querySelectorAll('*')).slice(0, 2000)) {
    const bg = getComputedStyle(el).backgroundImage
    if (bg && bg !== 'none' && backgroundUrls.size < 200) {
      for (const match of bg.matchAll(/url\((['"]?)(.*?)\1\)/g)) {
        const url = absolute(match[2])
        if (url.startsWith('data:')) addData(url)
        else if (url) backgroundUrls.add(url)
      }
    }
  }
  const faces = []
  const seenFaces = new Set()
  for (const sheet of Array.from(document.styleSheets)) {
    let rules
    try { rules = sheet.cssRules } catch { continue }
    if (!rules) continue
    for (const rule of Array.from(rules)) {
      if (!rule || rule.constructor?.name !== 'CSSFontFaceRule' && !(rule.type === 5)) continue
      const style = rule.style
      const family = style.getPropertyValue('font-family').trim()
      const src = style.getPropertyValue('src').trim()
      if (!family || !src) continue
      const sources = []
      for (const match of src.matchAll(/url\(\s*(['"]?)(.*?)\1\s*\)(?:\s*format\(\s*(['"]?)([^'")]+)\3\s*\))?/g)) {
        sources.push({ url: absolute(match[2]), format: (match[4] || '').trim() })
      }
      if (!sources.length) continue
      const face = {
        family,
        style: style.getPropertyValue('font-style').trim(),
        weight: style.getPropertyValue('font-weight').trim(),
        display: style.getPropertyValue('font-display').trim(),
        stretch: style.getPropertyValue('font-stretch').trim(),
        unicodeRange: style.getPropertyValue('unicode-range').trim(),
        sources,
      }
      const key = JSON.stringify([family, face.style, face.weight, face.stretch, face.unicodeRange, sources.map((s) => s.url)])
      if (seenFaces.has(key)) continue
      seenFaces.add(key)
      if (faces.length < 60) faces.push(face)
    }
  }
  return {
    url: location.href,
    title: document.title,
    dataUrls,
    backgroundUrls: [...backgroundUrls].slice(0, 200),
    faces,
    counts: {
      stylesheets: document.styleSheets.length,
      facesReadable: faces.length,
    },
  }
}

function buildFontsCss(faces, savedByUrl) {
  const blocks = []
  const seen = new Set()
  let dropped = 0
  for (const face of faces) {
    const localSources = face.sources
      .map((source) => ({ ...source, saved: savedByUrl.get(source.url) }))
      .filter((source) => source.saved)
    if (localSources.length === 0) { dropped += 1; continue }
    const formatMap = { woff2: 'woff2', woff: 'woff', ttf: 'truetype', otf: 'opentype', svg: 'svg' }
    const src = localSources.map((source) => {
      const relative = source.saved.path.replace(/^fonts\//, '')
      const guessedFormat = source.format || formatMap[(path.extname(source.saved.path).slice(1) || '').toLowerCase()] || ''
      return `url("./${relative}")${guessedFormat ? ` format("${guessedFormat}")` : ''}`
    }).join(',\n       ')
    const lines = ['@font-face {', `  font-family: ${face.family};`]
    if (face.style) lines.push(`  font-style: ${face.style};`)
    if (face.weight) lines.push(`  font-weight: ${face.weight};`)
    if (face.stretch) lines.push(`  font-stretch: ${face.stretch};`)
    if (face.display) lines.push(`  font-display: ${face.display};`)
    if (face.unicodeRange) lines.push(`  unicode-range: ${face.unicodeRange};`)
    lines.push(`  src: ${src};`, '}')
    const block = lines.join('\n')
    if (seen.has(block)) continue
    seen.add(block)
    blocks.push(block)
  }
  if (!blocks.length) return null
  return `/* Font-face rules captured from the inspected page. Check each font license before redistribution. */\n${blocks.join('\n\n')}\n`
}

async function run() {
  const { options, positionals } = parseOptions(process.argv.slice(2), {
    flags: ['no-scroll', 'json', 'no-sandbox'],
    values: ['out', 'types', 'max-asset-mb', 'max-total-mb', 'label', 'browser', 'deadline'],
  })
  if (options.help) {
    process.stdout.write(HELP)
    return
  }
  if (positionals.length !== 1) throw new UsageError('Name exactly one URL or file path. Try --help.')
  if (!options.out) throw new UsageError('--out is required for harvest. Try --help.')
  const input = positionals[0]
  const url = toNavigableUrl(input)
  const types = (options.types ?? 'image,font,media').split(',').map((value) => value.trim().toLowerCase()).filter(Boolean)
  if (types.length === 0 || types.some((type) => !TYPES.includes(type))) {
    throw new UsageError(`--types must be a comma-separated subset of: ${TYPES.join(', ')}.`)
  }
  const typeSet = new Set(types)
  const maxAssetMb = intOption(options.maxAssetMb, '--max-asset-mb', { fallback: 20, min: 0.001, max: 200, integer: false })
  const maxTotalMb = intOption(options.maxTotalMb, '--max-total-mb', { fallback: 200, min: 0.01, max: 2000, integer: false })
  const maxAssetBytes = Math.round(maxAssetMb * 1024 * 1024)
  const maxTotalBytes = Math.round(maxTotalMb * 1024 * 1024)
  const deadlineSec = intOption(options.deadline, '--deadline', { fallback: 180, min: 10, max: 600 })
  const label = slugify(options.label ?? 'harvest')
  const cwd = process.cwd()
  const outDir = path.resolve(options.out)
  await mkdir(outDir, { recursive: true })
  // Keep .design working folders self-ignored when the output lives there.
  if (outDir.startsWith(path.join(cwd, '.design') + path.sep)) {
    await prepareOutDir({ out: outDir, cwd, kind: 'clone' })
  }

  const manifest = {
    schemaVersion: 1,
    generator: 'dsh-design-craft harvest',
    generatedAt: new Date().toISOString(),
    label,
    source: { input, finalUrl: '', title: '' },
    options: { types, maxAssetBytes, maxTotalBytes, scroll: !options.noScroll },
    assets: [],
    skipped: [],
    missing: [],
    fontFaces: [],
    fontsCss: null,
    warnings: [],
  }

  const records = []
  const skipped = []
  const pendingFetches = new Set()
  let collected = null
  let bufferedBytes = 0
  const noteSkip = (url, reason) => {
    if (skipped.length >= 100) return
    const text = String(url ?? '')
    skipped.push({ url: text.startsWith('data:') ? 'data:…' : text.slice(0, 300), reason })
  }
  const pushRecord = (record, buffer) => {
    if (bufferedBytes + buffer.length > maxTotalBytes) {
      noteSkip(record.url, `total size limit of ${maxTotalBytes} bytes reached`)
      return
    }
    bufferedBytes += buffer.length
    records.push({ ...record, buffer })
  }

  let browser = null
  let page = null
  let timer = null
  try {
    browser = startBrowser({ exe: options.browser, cwd, noSandbox: Boolean(options.noSandbox) })
    timer = setTimeout(() => {
      process.stderr.write(`harvest: deadline of ${deadlineSec}s exceeded\n`)
      try { browser?.kill() } catch { /* exiting */ }
      process.exit(1)
    }, deadlineSec * 1000)
    timer.unref?.()
    await browser.ready
    page = await Page.open(browser)
    await page.setViewport({ width: 1440, height: 900, scale: 1, mobile: false })

    const responseMeta = new Map()
    page.onCdp((method, params) => {
      if (method === 'Network.responseReceived') {
        const response = params?.response || {}
        const kind = kindOf(params?.type, response.mimeType)
        if (!kind) return
        responseMeta.set(params.requestId, {
          url: response.url || '',
          kind,
          declaredMime: response.mimeType || '',
          status: response.status || 0,
          type: params.type || '',
        })
      } else if (method === 'Network.loadingFinished') {
        const meta = responseMeta.get(params?.requestId)
        if (!meta) return
        responseMeta.delete(params.requestId)
        if ((params.encodedDataLength || 0) > maxAssetBytes + 4096) {
          noteSkip(meta.url, `larger than ${maxAssetBytes} bytes`)
          return
        }
        const job = (async () => {
          try {
            const body = await page.call('Network.getResponseBody', { requestId: params.requestId }, 20_000)
            const buffer = Buffer.from(body.body || '', body.base64Encoded ? 'base64' : 'utf8')
            if (buffer.length > maxAssetBytes) {
              noteSkip(meta.url, `larger than ${maxAssetBytes} bytes`)
              return
            }
            pushRecord({ ...meta, origin: 'network' }, buffer)
          } catch (error) {
            noteSkip(meta.url, `response body unavailable: ${error.message}`)
          }
        })()
        pendingFetches.add(job)
        job.finally(() => pendingFetches.delete(job))
      }
    })

    await page.navigate(url, { timeoutMs: 30_000, idleTimeoutMs: 8000, waitMs: 600 })
    if (!options.noScroll) {
      await page.scrollThrough()
      await page.waitForNetworkIdle({ timeoutMs: 4000, quietMs: 400 })
      await page.waitForFonts(3000)
      await sleep(300)
    }
    const drainPending = async () => {
      for (let round = 0; round < 4 && pendingFetches.size > 0; round += 1) {
        await Promise.allSettled([...pendingFetches])
        await sleep(80)
      }
      await sleep(120)
      // Some requests (notably CSS background images) expose a readable
      // response body without ever emitting Network.loadingFinished. Fetch
      // every remaining candidate body before the page is closed. A couple of
      // short retries cover a body that is finalized microseconds later.
      for (const [requestId, meta] of [...responseMeta.entries()]) {
        let captured = false
        let lastError = ''
        for (let attempt = 0; attempt < 3 && !captured; attempt += 1) {
          try {
            const body = await page.call('Network.getResponseBody', { requestId }, 10_000)
            const buffer = Buffer.from(body.body || '', body.base64Encoded ? 'base64' : 'utf8')
            if (buffer.length > maxAssetBytes) {
              noteSkip(meta.url, `larger than ${maxAssetBytes} bytes`)
            } else {
              pushRecord({ ...meta, origin: 'network' }, buffer)
            }
            captured = true
          } catch (error) {
            lastError = error.message
            await sleep(120)
          }
        }
        responseMeta.delete(requestId)
        if (!captured) noteSkip(meta.url, `response body unavailable: ${lastError}`)
      }
      for (let round = 0; round < 4 && pendingFetches.size > 0; round += 1) {
        await Promise.allSettled([...pendingFetches])
        await sleep(80)
      }
    }
    await drainPending()
    collected = await page.evaluate(collectPageAssets, Math.min(3 * 1024 * 1024, Math.floor(maxAssetBytes * 1.4)))
    // Reading computed styles can start background-image requests. Let those
    // settle and drain again so the manifest is complete before teardown.
    await page.waitForNetworkIdle({ timeoutMs: 2000, quietMs: 250 })
    await sleep(120)
    await drainPending()
    manifest.source.finalUrl = collected.url
    manifest.source.title = collected.title
    manifest.fontFaces = collected.faces.map((face) => ({ ...face, local: false }))
    manifest.warnings.push(...page.diagnostics().warnings)
  } finally {
    if (timer) clearTimeout(timer)
    if (page) await page.close().catch(() => {})
    if (browser) { try { await browser.close() } catch { try { browser.kill() } catch { /* gone */ } } }
  }

  // Decode inline data URLs from the page.
  for (const dataUrl of collected.dataUrls || []) {
    const decoded = decodeDataUrl(dataUrl, maxAssetBytes)
    if (decoded.error) {
      noteSkip(dataUrl, decoded.error)
      continue
    }
    const kind = kindOf('', decoded.mime)
    if (!kind) continue
    pushRecord({ url: `data:${decoded.mime}`, kind, declaredMime: decoded.mime, status: 200, type: 'Data', origin: 'data', originalDataUrlLength: dataUrl.length }, decoded.buffer)
  }

  const savedByUrl = new Map()
  const savedByName = new Map()
  let totalSavedBytes = 0
  const addSkipped = (url, reason) => {
    if (skipped.length >= 100) return
    skipped.push({ url: String(url).slice(0, 300), reason })
  }
  const saveAsset = async (record, buffer, sniffed) => {
    const kind = sniffed.kind
    if (!typeSet.has(kind)) { addSkipped(record.url, `type "${kind}" not requested`); return null }
    const isInline = record.origin === 'data' || String(record.url).startsWith('data:')
    const hash = sha256(buffer)
    const displayUrl = isInline ? `data:${sniffed.mime};sha256:${hash.slice(0, 8)}` : record.url
    const existing = savedByName.get(hash)
    if (existing) {
      if (!existing.urls.includes(displayUrl)) existing.urls.push(displayUrl)
      return existing
    }
    if (totalSavedBytes + buffer.length > maxTotalBytes) {
      addSkipped(record.url, `total size limit of ${maxTotalBytes} bytes reached`)
      return null
    }
    const host = safeHost(record.url)
    const base = sanitizeFilename(baseNameFromUrl(record.url).replace(/\.[a-z0-9]+$/i, ''), 'asset')
    const dirName = `${kind}s`
    const relative = `${dirName}/${host}/${base}-${hash.slice(0, 8)}${sniffed.ext}`
    const file = path.join(outDir, relative)
    await mkdir(path.dirname(file), { recursive: true })
    await writeFile(file, buffer)
    const entry = {
      url: displayUrl,
      urls: [displayUrl],
      source: isInline ? 'data' : record.origin,
      kind,
      declaredMime: record.declaredMime || '',
      mime: sniffed.mime,
      path: relative,
      bytes: buffer.length,
      sha256: hash,
      ...(record.status ? { status: record.status } : {}),
    }
    manifest.assets.push(entry)
    savedByName.set(hash, entry)
    totalSavedBytes += buffer.length
    return entry
  }

  const seenRecords = new Set()
  for (const record of records) {
    const key = record.origin === 'data' ? `data:${record.buffer.length}:${sha256(record.buffer)}` : record.url
    if (seenRecords.has(key)) continue
    seenRecords.add(key)
    const sniffed = sniffContent(record.buffer)
    if (!sniffed || !['image', 'font', 'media'].includes(sniffed.kind)) {
      addSkipped(record.url, `content is not an image, font, or media asset (declared ${record.declaredMime || 'unknown'})`)
      continue
    }
    if (!typeSet.has(sniffed.kind)) continue
    try {
      const entry = await saveAsset(record, record.buffer, sniffed)
      if (entry && record.origin === 'network') savedByUrl.set(record.url, entry)
    } catch (error) {
      addSkipped(record.url, `could not save: ${error.message}`)
    }
  }

  // Record referenced URLs that were not captured (CSS backgrounds, etc.).
  const referenced = new Set([...(collected.backgroundUrls || [])])
  for (const face of collected.faces || []) for (const source of face.sources) referenced.add(source.url)
  for (const ref of referenced) {
    if (!ref || ref.startsWith('data:') || savedByUrl.has(ref)) continue
    if (kindFromUrl(ref) === 'reference') continue
    if (manifest.missing.length >= 100) break
    manifest.missing.push({ url: ref, kind: kindFromUrl(ref), reason: 'referenced but not captured' })
  }
  for (const base of new Set(skipped.map((entry) => entry.url))) {
    if (skipped.filter((entry) => entry.url === base).length > 0 && !base.startsWith('data:')) {
      const entry = skipped.find((item) => item.url === base)
      if (entry && manifest.skipped.length < 100) manifest.skipped.push({ url: base, reason: entry.reason })
    }
  }
  for (const face of manifest.fontFaces) {
    face.local = face.sources.some((source) => savedByUrl.has(source.url))
  }
  const css = buildFontsCss(collected.faces, savedByUrl)
  if (css) {
    const cssFile = path.join(outDir, 'fonts', 'fonts.css')
    await mkdir(path.dirname(cssFile), { recursive: true })
    await writeFileAtomic(cssFile, css)
    manifest.fontsCss = 'fonts/fonts.css'
  } else if (manifest.fontFaces.length > 0) {
    manifest.warnings.push('Font faces were found, but none of their sources were captured; fonts.css was not written.')
  }
  manifest.byUrl = {}
  for (const entry of manifest.assets) {
    for (const url of entry.urls ?? [entry.url]) manifest.byUrl[url] = entry.path
  }
  manifest.totals = {
    saved: manifest.assets.length,
    savedBytes: totalSavedBytes,
    skipped: manifest.skipped.length,
    missing: manifest.missing.length,
    fontFaces: manifest.fontFaces.length,
    readableFontFaces: manifest.fontFaces.filter((face) => face.local).length,
  }
  manifest.warnings = [...new Set(manifest.warnings)]
  await writeJson(path.join(outDir, 'manifest.json'), manifest)

  if (options.json) {
    process.stdout.write(`${JSON.stringify({
      ok: true,
      manifest: path.join(outDir, 'manifest.json'),
      fontsCss: manifest.fontsCss,
      totals: manifest.totals,
      warnings: manifest.warnings,
    }, null, 2)}\n`)
  } else {
    const lines = [
      `harvest: saved ${manifest.totals.saved} asset(s), ${manifest.totals.savedBytes} bytes; skipped ${manifest.totals.skipped}; referenced but missing ${manifest.totals.missing}`,
      `manifest: ${path.join(outDir, 'manifest.json')}`,
    ]
    if (manifest.fontsCss) lines.push(`fonts:    ${path.join(outDir, manifest.fontsCss)} (${manifest.totals.readableFontFaces}/${manifest.totals.fontFaces} faces resolved)`)
    for (const asset of manifest.assets.slice(0, 12)) lines.push(`- ${asset.kind} ${asset.path} (${asset.bytes} bytes)`)
    if (manifest.assets.length > 12) lines.push(`  … and ${manifest.assets.length - 12} more in the manifest`)
    for (const warning of manifest.warnings) lines.push(`warning: ${warning}`)
    process.stdout.write(`${lines.join('\n')}\n`)
  }
  process.exitCode = 0
}

run().catch((error) => fail(error, 'design-craft harvest'))
