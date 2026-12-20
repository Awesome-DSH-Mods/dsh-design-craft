import { test } from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { access, readFile } from 'node:fs/promises'
import {
  ROOT, browserPath, tempDir, cleanup, runNode, fixtureServer, htmlPage, pngSize, TINY_PNG, readJsonFile,
} from '../helpers.mjs'

const browserSkip = browserPath ? false : 'no local Chromium-family browser found'
const inspectScript = path.join(ROOT, 'scripts/inspect.mjs')
const compareScript = path.join(ROOT, 'scripts/compare.mjs')
const auditScript = path.join(ROOT, 'scripts/audit.mjs')
const env = () => ({ DESIGN_CRAFT_BROWSER: browserPath })
const exists = async (file) => { try { await access(file); return true } catch { return false } }

const variantBody = (label, color) => `<main>
  <h1>${label}</h1>
  <p>Shared copy for the comparison fixture.</p>
  <div style="height:420px;background:${color};padding:24px;font-size:24px">${label}</div>
  <div style="height:600px">Spacer block</div>
</main>`

const pageA = htmlPage({ title: 'Variant A', body: variantBody('Variant A', '#e8e0d2') })
const pageB = htmlPage({ title: 'Variant B', body: variantBody('Variant B', '#274b7a') })

const badAuditPage = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, user-scalable=no">
<title>Bad audit fixture</title>
<style>
  body { margin: 0; padding: 16px; font-family: Arial, sans-serif; color: #111; background: #fff; }
  p.low { color: #b8b8b8; background: #ffffff; }
  .wide { width: 1200px; height: 24px; background: #ddd; }
  button { padding: 0; border: 0; }
  input { height: 24px; width: 120px; }
</style>
</head>
<body>
  <h1>Bad audit fixture</h1>
  <h3>Skipped heading level</h3>
  <p class="low">Low contrast paragraph that is hard to read for everyone.</p>
  <div class="wide">Wide content</div>
  <img src="/dot.png" width="100" height="60">
  <img src="/missing.png" alt="Broken image" width="100" height="60">
  <button style="width: 32px; height: 24px;"></button>
  <button aria-label="Tiny target" style="width: 16px; height: 16px;"></button>
  <input type="text">
  <small style="font-size: 9px">Tiny text below twelve pixels</small>
</body>
</html>`

const goodAuditPage = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Good audit fixture</title>
<style>
  body { margin: 0; font-family: Arial, sans-serif; color: #111; background: #fff; font-size: 16px; }
  main { max-width: 720px; margin: 0 auto; padding: 24px; }
  button { min-height: 44px; padding: 10px 16px; font-size: 16px; }
  input { height: 40px; font-size: 16px; width: 220px; }
  label { display: block; margin-bottom: 6px; font-size: 16px; }
  img { display: block; }
</style>
</head>
<body>
  <main>
    <h1>Good audit fixture</h1>
    <p>Readable copy with strong contrast on a plain background.</p>
    <h2>Form</h2>
    <label for="email">Email</label>
    <input id="email" type="email">
    <button type="button">Save changes</button>
    <img src="/dot.png" alt="A small orange square" width="80" height="80">
  </main>
</body>
</html>`

test('compare reports pixel drift, writes diff and pair images, and supports gates', { skip: browserSkip }, async () => {
  const server = await fixtureServer({
    '/a': pageA,
    '/b': pageB,
    '/dot.png': { body: TINY_PNG, type: 'image/png' },
  })
  const work = await tempDir()
  try {
    const inspectA = await runNode(inspectScript, [`${server.url}/a`, '--out', path.join(work, 'a'), '--widths', '1440,390', '--full'], { cwd: work, env: env() })
    assert.equal(inspectA.status, 0, inspectA.stderr)
    const inspectB = await runNode(inspectScript, [`${server.url}/b`, '--out', path.join(work, 'b'), '--widths', '1440,390', '--full'], { cwd: work, env: env() })
    assert.equal(inspectB.status, 0, inspectB.stderr)

    const cmpOut = path.join(work, 'cmp')
    const compared = await runNode(compareScript, [path.join(work, 'a'), path.join(work, 'b'), '--out', cmpOut, '--label', 'a-vs-b', '--json'], { cwd: work, env: env() })
    assert.equal(compared.status, 0, compared.stderr)
    const summary = JSON.parse(compared.stdout)
    assert.equal(summary.ok, true)
    assert.equal(summary.pairs.length, 2)
    const report = await readJsonFile(path.join(cmpOut, 'compare.json'))
    assert.equal(report.mode, 'full')
    assert.equal(report.tolerance, 12)
    for (const pair of report.pairs) {
      assert.ok(pair.changedRatio > 0.03, `${pair.name} should detect the color block change`)
      assert.equal(pair.widthDelta, 0)
      assert.equal(pair.heightDelta, 0)
      assert.ok(pair.changedPixels > 0)
      assert.ok(pair.boundingBox.width > 100 && pair.boundingBox.height > 100)
      assert.equal(pair.bands.length, 16)
      assert.ok(await exists(path.join(cmpOut, pair.diffImage)))
      assert.ok(await exists(path.join(cmpOut, pair.pairImage)))
      const diff = await readFile(path.join(cmpOut, pair.diffImage))
      assert.ok(pngSize(diff))
    }
    const markdown = await readFile(path.join(cmpOut, 'compare.md'), 'utf8')
    assert.match(markdown, /Screenshot comparison/)
    assert.match(markdown, /Pixel ratios are a signal/)

    // Comparing a capture with itself yields no change.
    const sameOut = path.join(work, 'same')
    const same = await runNode(compareScript, [path.join(work, 'a'), path.join(work, 'a'), '--out', sameOut, '--json'], { cwd: work, env: env() })
    assert.equal(same.status, 0, same.stderr)
    const sameReport = await readJsonFile(path.join(sameOut, 'compare.json'))
    assert.ok(sameReport.pairs.every((pair) => pair.changedRatio === 0 && pair.changedPixels === 0))

    // --max-diff gates with exit code 2.
    const gated = await runNode(compareScript, [path.join(work, 'a'), path.join(work, 'b'), '--out', path.join(work, 'gate'), '--max-diff', '0.001', '--json'], { cwd: work, env: env() })
    assert.equal(gated.status, 2, gated.stderr)
    assert.equal(JSON.parse(gated.stdout).ok, false)

    // Raw image inputs and size mismatch handling.
    const imgOut = path.join(work, 'images')
    const images = await runNode(compareScript, [path.join(work, 'a/screenshots/390.png'), path.join(work, 'b/screenshots/390.png'), '--out', imgOut, '--json'], { cwd: work, env: env() })
    assert.equal(images.status, 0, images.stderr)
    const imgReport = await readJsonFile(path.join(imgOut, 'compare.json'))
    assert.equal(imgReport.mode, 'image')
    assert.equal(imgReport.pairs[0].reference.width, 390)
    assert.ok(imgReport.pairs[0].changedRatio > 0.01)

    const mismatchOut = path.join(work, 'mismatch')
    const mismatch = await runNode(compareScript, [
      path.join(work, 'a/screenshots/1440.png'), path.join(work, 'a/screenshots/1440-full.png'),
      '--out', mismatchOut, '--json',
    ], { cwd: work, env: env() })
    assert.equal(mismatch.status, 0, mismatch.stderr)
    const mismatchReport = await readJsonFile(path.join(mismatchOut, 'compare.json'))
    assert.ok(mismatchReport.pairs[0].heightDelta < 0)
    assert.ok(mismatchReport.warnings.some((warning) => /dimensions differ/.test(warning)))

    // Viewport mode and missing-width warnings.
    const viewportOut = path.join(work, 'viewport')
    const viewport = await runNode(compareScript, [path.join(work, 'a'), path.join(work, 'b'), '--out', viewportOut, '--mode', 'viewport'], { cwd: work, env: env() })
    assert.equal(viewport.status, 0, viewport.stderr)
    const viewportReport = await readJsonFile(path.join(viewportOut, 'compare.json'))
    assert.equal(viewportReport.mode, 'viewport')
    assert.ok(viewportReport.pairs.every((pair) => pair.reference.height === 900))
  } finally {
    await server.close()
    await cleanup(work)
  }
})

test('compare validates its inputs and mode', async () => {
  const work = await tempDir()
  try {
    const one = await runNode(compareScript, ['only-one'], { cwd: work })
    assert.equal(one.status, 1)
    assert.match(one.stderr, /reference and a candidate|Usage/)
    const missing = await runNode(compareScript, ['nope-a.png', 'nope-b.png'], { cwd: work })
    assert.equal(missing.status, 1)
    assert.match(missing.stderr, /not found/)
  } finally {
    await cleanup(work)
  }
})

test('audit finds seeded accessibility and robustness defects and passes a clean page', { skip: browserSkip }, async () => {
  const server = await fixtureServer({
    '/bad': badAuditPage,
    '/good': goodAuditPage,
    '/dot.png': { body: TINY_PNG, type: 'image/png' },
  })
  const work = await tempDir()
  try {
    const badOut = path.join(work, 'bad')
    const bad = await runNode(auditScript, [`${server.url}/bad`, '--out', badOut, '--label', 'bad', '--widths', '1440,390', '--json'], { cwd: work, env: env() })
    assert.equal(bad.status, 2, `expected error findings: ${bad.stderr}\n${bad.stdout.slice(0, 600)}`)
    const badSummary = JSON.parse(bad.stdout)
    assert.equal(badSummary.ok, false)
    assert.ok(badSummary.summary.errors >= 6)
    const badReport = await readJsonFile(path.join(badOut, 'audit.json'))
    const byRule = new Map()
    for (const finding of badReport.findings) {
      if (!byRule.has(finding.rule)) byRule.set(finding.rule, [])
      byRule.get(finding.rule).push(finding)
    }
    for (const rule of [
      'contrast', 'overflow', 'missing-alt', 'broken-image', 'missing-name',
      'missing-label', 'zoom-blocked', 'tiny-text', 'heading-order', 'landmark', 'small-target',
    ]) {
      assert.ok(byRule.has(rule), `expected audit rule ${rule}; got ${[...byRule.keys()].join(', ')}`)
    }
    assert.ok(byRule.get('contrast').some((finding) => /Low contrast paragraph/.test(finding.evidence || '')))
    assert.ok(byRule.get('overflow').some((finding) => finding.width === 390))
    assert.ok(!byRule.get('overflow').some((finding) => finding.width === 1440), 'no overflow at desktop width')
    assert.deepEqual(byRule.get('missing-alt').map((finding) => finding.width).sort((a, b) => a - b), [390, 1440])
    const markdown = await readFile(path.join(badOut, 'audit.md'), 'utf8')
    assert.match(markdown, /Rendered audit: bad/)
    assert.match(markdown, /Automated findings are a floor/)

    const goodOut = path.join(work, 'good')
    const good = await runNode(auditScript, [`${server.url}/good`, '--out', goodOut, '--label', 'good', '--widths', '1440,390', '--json'], { cwd: work, env: env() })
    assert.equal(good.status, 0, `${good.stderr}\n${good.stdout.slice(0, 1000)}`)
    const goodSummary = JSON.parse(good.stdout)
    assert.equal(goodSummary.ok, true)
    assert.equal(goodSummary.summary.errors, 0)
    const goodReport = await readJsonFile(path.join(goodOut, 'audit.json'))
    assert.equal(goodReport.views.length, 2)
    assert.ok(goodReport.findings.filter((finding) => finding.severity === 'error').length === 0)
  } finally {
    await server.close()
    await cleanup(work)
  }
})

test('audit reports navigation failure as exit 1', { skip: browserSkip }, async () => {
  const work = await tempDir()
  try {
    const out = path.join(work, 'fail')
    const run = await runNode(auditScript, ['http://127.0.0.1:1/', '--out', out, '--timeout', '3000', '--deadline', '20', '--json'], { cwd: work, env: env(), timeoutMs: 60_000 })
    assert.equal(run.status, 1, run.stdout + run.stderr)
    const report = await readJsonFile(path.join(out, 'audit.json'))
    assert.ok(report.errors.length > 0)
    assert.equal(report.views.length, 0)
  } finally {
    await cleanup(work)
  }
})
