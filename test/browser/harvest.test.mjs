import { test } from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { readFile, readdir } from 'node:fs/promises'
import {
  ROOT, browserPath, tempDir, cleanup, runNode, fixtureServer, readJsonFile,
} from '../helpers.mjs'
import { sniffContent } from '../../scripts/lib/files.mjs'

const browserSkip = browserPath ? false : 'no local Chromium-family browser found'
const script = path.join(ROOT, 'scripts/harvest.mjs')
const env = () => ({ DESIGN_CRAFT_BROWSER: browserPath })
const fontBytes = await readFile(path.join(ROOT, 'test/fixtures/fonts/figtree-latin.woff2'))
// 1x1 opaque red PNG, distinct from the 8x8 fixture PNG.
const RED_PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')
const ORANGE_SQUARE = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAYAAADED76LAAAAFElEQVR4nGP8z8Dwn4EIwESMolGFlCkEAG9wAgH0f0nAAAAAAElFTkSuQmCC', 'base64')

const page = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Harvest fixture</title>
<link rel="stylesheet" href="/style.css">
</head>
<body>
<main>
  <h1>Assets on this page</h1>
  <img src="/dot.png" alt="A dot" width="40" height="40">
  <img src="/assets/caf%C3%A9%20pic.png" alt="Cafe picture" width="40" height="40">
  <img src="/fake.png" alt="Fake image" width="40" height="40">
  <img src="data:image/png;base64,${RED_PIXEL.toString('base64')}" alt="Inline pixel" width="20" height="20">
  <div class="bg" style="width: 160px; height: 80px; background-image: url('/bg.png'); background-size: cover;">Background</div>
</main>
</body>
</html>`

const style = `@font-face {
  font-family: "Figtree Test";
  src: url("/fonts/figtree.woff2") format("woff2");
  font-weight: 400;
  font-style: normal;
}
body { font-family: "Figtree Test", sans-serif; color: #1b1b1b; background: #ffffff; }
`

async function startServer() {
  return fixtureServer({
    '/': page,
    '/style.css': { body: style, type: 'text/css; charset=utf-8' },
    '/dot.png': { body: ORANGE_SQUARE, type: 'image/png' },
    '/bg.png': { body: RED_PIXEL, type: 'image/png' },
    '/assets/caf%C3%A9%20pic.png': { body: RED_PIXEL, type: 'image/png' },
    '/fake.png': { body: '<html><body>Not an image</body></html>', type: 'image/png' },
    '/fonts/figtree.woff2': { body: fontBytes, type: 'font/woff2' },
    '/hidden.png': { body: ORANGE_SQUARE, type: 'image/png' },
  })
}

async function walkFiles(dir, base = '') {
  const out = []
  for (const entry of await readdir(path.join(dir, base), { withFileTypes: true })) {
    const rel = base ? `${base}/${entry.name}` : entry.name
    if (entry.isDirectory()) out.push(...await walkFiles(dir, rel))
    else out.push(rel)
  }
  return out
}

test('harvest captures real images and fonts, verifies bytes, and writes a manifest', { skip: browserSkip }, async () => {
  const server = await startServer()
  const work = await tempDir()
  try {
    const out = path.join(work, 'assets')
    const run = await runNode(script, [`${server.url}/`, '--out', out, '--json'], { cwd: work, env: env(), timeoutMs: 120_000 })
    assert.equal(run.status, 0, run.stderr)
    const summary = JSON.parse(run.stdout)
    assert.equal(summary.ok, true)
    assert.ok(summary.fontsCss)
    const manifest = await readJsonFile(path.join(out, 'manifest.json'))
    assert.equal(manifest.source.title, 'Harvest fixture')
    const kinds = manifest.assets.map((asset) => asset.kind)
    assert.ok(kinds.includes('image'))
    assert.ok(kinds.includes('font'))
    assert.ok(!manifest.assets.some((asset) => /\.(js|html|css)$/i.test(asset.url) && asset.kind !== 'image'), 'no scripts, html, or css assets')
    assert.ok(manifest.assets.every((asset) => asset.kind === 'image' || asset.kind === 'font'))
    assert.equal(manifest.assets.filter((asset) => asset.source === 'data').length, 1)

    const fontEntry = manifest.assets.find((asset) => asset.kind === 'font')
    assert.equal(fontEntry.mime, 'font/woff2')
    assert.equal(fontEntry.bytes, fontBytes.length)
    assert.ok(await readFile(path.join(out, fontEntry.path)).then((buffer) => buffer.equals(fontBytes)))
    assert.ok(fontEntry.path.startsWith('fonts/'))

    const imageEntries = manifest.assets.filter((asset) => asset.kind === 'image' && asset.source === 'network')
    assert.ok(imageEntries.length >= 1)
    assert.ok(manifest.assets.filter((asset) => asset.kind === 'image').length >= 2)
    for (const urlPath of ['/dot.png', '/bg.png', '/assets/caf%C3%A9%20pic.png']) {
      const local = manifest.byUrl[`${server.url}${urlPath}`]
      assert.ok(local && local.startsWith('images/'), `${urlPath} maps to a local image`)
      assert.ok(await readFile(path.join(out, local)).then((buffer) => sniffContent(buffer)?.kind === 'image'))
    }
    const inlineKey = Object.keys(manifest.byUrl).find((key) => key.startsWith('data:image/png;sha256:'))
    assert.ok(inlineKey && manifest.byUrl[inlineKey].startsWith('images/inline/'))
    assert.ok(Object.values(manifest.byUrl).every((local) => typeof local === 'string' && local.length > 0))
    for (const entry of manifest.assets) {
      assert.ok(entry.path.startsWith(`${entry.kind}s/`))
      assert.ok(!entry.path.includes('..'))
      assert.ok(!/[\s:*?"<>|]/.test(entry.path), `safe path: ${entry.path}`)
      const bytes = await readFile(path.join(out, entry.path))
      assert.equal(bytes.length, entry.bytes)
    }

    // The HTML returned for fake.png is refused as an image.
    assert.ok(manifest.skipped.some((entry) => entry.url.endsWith('/fake.png') && /not an image, font, or media/.test(entry.reason)))

    const faces = manifest.fontFaces
    assert.equal(faces.length, 1)
    assert.equal(faces[0].local, true)
    assert.match(faces[0].family, /Figtree Test/)
    const fontsCss = await readFile(path.join(out, 'fonts/fonts.css'), 'utf8')
    assert.match(fontsCss, /@font-face \{/)
    assert.match(fontsCss, /font-family: "Figtree Test";/)
    assert.match(fontsCss, /url\("\.\/127\.0\.0\.1\/figtree-.*\.woff2"\) format\("woff2"\)/)
    assert.match(fontsCss, /Check each font license/)
    assert.equal(manifest.fontsCss, 'fonts/fonts.css')

    const files = await walkFiles(out)
    assert.ok(files.includes('manifest.json'))
    assert.ok(files.includes('fonts/fonts.css'))
    assert.ok(files.every((file) => file === 'manifest.json' || file === 'fonts/fonts.css' || /^(images|fonts|media)\//.test(file)), `unexpected files: ${files.join(', ')}`)
    assert.ok(!files.some((file) => file.endsWith('.css') && file !== 'fonts/fonts.css'))
    assert.ok(!files.some((file) => file.endsWith('.js') || file.endsWith('.html')))
  } finally {
    await server.close()
    await cleanup(work)
  }
})

test('harvest respects type filters and per-asset size caps while keeping the manifest honest', { skip: browserSkip }, async () => {
  const server = await startServer()
  const work = await tempDir()
  try {
    const imagesOnly = path.join(work, 'images-only')
    const run = await runNode(script, [`${server.url}/`, '--out', imagesOnly, '--types', 'image', '--json'], { cwd: work, env: env(), timeoutMs: 120_000 })
    assert.equal(run.status, 0, run.stderr)
    const manifest = await readJsonFile(path.join(imagesOnly, 'manifest.json'))
    assert.ok(manifest.assets.length > 0)
    assert.ok(manifest.assets.every((asset) => asset.kind === 'image'))
    assert.ok(manifest.fontFaces.length === 1 && manifest.fontFaces[0].local === false)
    assert.equal(manifest.fontsCss, null)
    assert.ok(manifest.warnings.some((warning) => /fonts\.css was not written/.test(warning)))
    const files = await walkFiles(imagesOnly)
    assert.ok(!files.some((file) => file.startsWith('fonts/')))

    const tiny = path.join(work, 'tiny')
    const capped = await runNode(script, [`${server.url}/`, '--out', tiny, '--max-asset-mb', '0.001', '--json'], { cwd: work, env: env(), timeoutMs: 120_000 })
    assert.equal(capped.status, 0, capped.stderr)
    const cappedManifest = await readJsonFile(path.join(tiny, 'manifest.json'))
    assert.ok(cappedManifest.assets.every((asset) => asset.bytes <= 1049), 'no asset above the cap is saved')
    assert.ok(!cappedManifest.assets.some((asset) => asset.kind === 'font'), 'the 20KB font is over the cap')
    assert.ok(cappedManifest.skipped.some((entry) => /woff2/.test(entry.url) && /larger than/.test(entry.reason)))
  } finally {
    await server.close()
    await cleanup(work)
  }
})

test('harvest validates arguments', async () => {
  const work = await tempDir()
  try {
    const noOut = await runNode(script, ['https://example.com'], { cwd: work })
    assert.equal(noOut.status, 1)
    assert.match(noOut.stderr, /--out is required/)
    const badTypes = await runNode(script, ['https://example.com', '--out', path.join(work, 'x'), '--types', 'script'], { cwd: work })
    assert.equal(badTypes.status, 1)
    assert.match(badTypes.stderr, /--types/)
  } finally {
    await cleanup(work)
  }
})
