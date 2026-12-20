import { test } from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises'
import {
  ROOT, browserPath, tempDir, cleanup, runNode, fixtureServer, htmlPage, pngSize, TINY_PNG, readJsonFile,
} from '../helpers.mjs'

const browserSkip = browserPath ? false : 'no local Chromium-family browser found'
const script = path.join(ROOT, 'scripts/inspect.mjs')
const baseEnv = () => ({ DESIGN_CRAFT_BROWSER: browserPath })

const basicPage = htmlPage({
  title: 'Inspect fixture',
  body: `<header class="site"><nav aria-label="Primary"><a href="/docs">Docs</a> <a href="https://example.org/">External</a></nav></header>
<main>
  <h1>Hello fixture</h1>
  <p class="muted">A short sentence for the body typography role.</p>
  <img src="/dot.png" alt="An orange square" width="80" height="80">
  <div class="row">
    <button id="toggle" type="button" aria-controls="panel" aria-expanded="false">Open panel</button>
    <a href="/docs">Read the docs</a>
  </div>
  <section id="panel" hidden><h2>Panel opened</h2><p>More information appears here.</p></section>
  <section><h2>Second section</h2><div style="height:700px">tall spacer</div></section>
</main>
<script>
  const button = document.getElementById('toggle');
  button.addEventListener('click', () => {
    const panel = document.getElementById('panel');
    panel.hidden = !panel.hidden;
    button.setAttribute('aria-expanded', String(!panel.hidden));
  });
</script>`,
})

const overflowPage = htmlPage({
  title: 'Overflow fixture',
  body: '<main><h1>Wide content</h1><div style="width:1200px;height:40px;background:#ccc">Wide block</div></main>',
})

const tallPage = htmlPage({
  title: 'Tall fixture',
  body: '<main><h1>Tall page</h1><div style="height:18000px;background:linear-gradient(#eee,#ddd)"></div><p>End of the tall page.</p></main>',
})

async function withServer(run) {
  const server = await fixtureServer({
    '/basic': basicPage,
    '/overflow': overflowPage,
    '/tall': tallPage,
    '/dot.png': { body: TINY_PNG, type: 'image/png' },
  })
  try {
    return await run(server)
  } finally {
    await server.close()
  }
}

test('inspect captures two widths, full pages, and action states with evidence', { skip: browserSkip }, async () => {
  await withServer(async (server) => {
    const work = await tempDir()
    try {
      const actions = path.join(work, 'actions.json')
      await writeFile(actions, JSON.stringify({
        steps: [
          { do: 'click', selector: '#toggle' },
          { do: 'wait', ms: 120 },
          { do: 'press', key: 'Tab' },
          { do: 'scroll', target: '#panel' },
        ],
      }))
      const out = path.join(work, 'out')
      const run = await runNode(script, [
        `${server.url}/basic`, '--out', out, '--label', 'basic',
        '--widths', '1440,390', '--full', '--actions', actions, '--json',
      ], { cwd: work, env: baseEnv() })
      assert.equal(run.status, 0, run.stderr)
      const summary = JSON.parse(run.stdout)
      assert.equal(summary.ok, true)
      assert.equal(summary.views.length, 2)
      const report = await readJsonFile(path.join(out, 'report.json'))
      assert.equal(report.schemaVersion, 1)
      assert.equal(report.source.title, 'Inspect fixture')
      assert.equal(report.source.finalUrl, `${server.url}/basic`)
      assert.match(report.environment.browserProduct, /Chrome|Chromium|Headless/)
      assert.equal(report.views.length, 2)
      assert.equal(report.errors.length, 0)

      const desktop = report.views[0]
      const phone = report.views.find((view) => view.width === 390)
      assert.equal(desktop.width, 1440)
      assert.equal(desktop.mobile, false)
      assert.equal(phone.mobile, true)
      const page = desktop.page
      assert.equal(page.title, 'Inspect fixture')
      assert.equal(page.lang, 'en')
      assert.equal(page.counts.images, 1)
      assert.equal(page.images[0].alt, 'An orange square')
      assert.equal(page.images[0].displayed, true)
      assert.ok(page.typography.some((entry) => entry.selector === 'h1' && entry.fontFamily.includes('Georgia')))
      const body = page.typography.find((entry) => entry.selector === 'body')
      assert.equal(body.fontSize, '16px')
      assert.equal(page.colors.variables['--ink'], '#1c1c1e')
      assert.ok(page.colors.topBackground.length > 0)
      assert.ok(page.headings.some((heading) => heading.level === 1 && heading.text === 'Hello fixture'))
      assert.ok(page.links.some((link) => link.href === `${server.url}/docs`))
      assert.ok(!page.links.some((link) => link.href.includes('example.org')), 'cross-origin links are not route candidates')
      assert.equal(page.overflow.hasOverflow, false)
      assert.ok(page.sections.length >= 2)
      assert.equal(page.frameworkHints.length, 0)
      assert.equal(page.reducedMotion, false)

      // Screenshot files and dimensions.
      for (const view of report.views) {
        const viewport = await readFile(path.join(out, view.screenshots.viewport))
        const full = await readFile(path.join(out, view.screenshots.full))
        assert.deepEqual(pngSize(viewport), { width: view.width, height: 900 })
        const fullSize = pngSize(full)
        assert.equal(fullSize.width, view.width)
        assert.ok(fullSize.height > 900, 'full-page capture is taller than the viewport')
        assert.equal(view.full.truncated, false)
        assert.equal(view.states.length, 4)
        for (const state of view.states) {
          assert.equal(state.ok, true)
          assert.ok(state.screenshot.startsWith('states/'))
          const image = await readFile(path.join(out, state.screenshot))
          assert.deepEqual(pngSize(image), { width: view.width, height: 900 })
          assert.equal(typeof state.state.url, 'string')
        }
        const clicked = view.states[0]
        assert.equal(clicked.do, 'click')
        assert.match(clicked.state.activeElement, /button/)
      }
      assert.equal(report.options.scroll, false)
      assert.ok(report.options.full)
      const summaryFile = await readFile(path.join(out, 'summary.md'), 'utf8')
      assert.match(summaryFile, /untrusted content/)
      assert.match(summaryFile, /## 1440px/)
      assert.match(summaryFile, /## 390px/)
    } finally {
      await cleanup(work)
    }
  })
})

test('inspect reports horizontal overflow and caps tall full-page screenshots', { skip: browserSkip }, async () => {
  await withServer(async (server) => {
    const work = await tempDir()
    try {
      const overflowOut = path.join(work, 'overflow')
      const overflowRun = await runNode(script, [
        `${server.url}/overflow`, '--out', overflowOut, '--label', 'overflow', '--widths', '390', '--json',
      ], { cwd: work, env: baseEnv() })
      assert.equal(overflowRun.status, 0, overflowRun.stderr)
      const overflowReport = await readJsonFile(path.join(overflowOut, 'report.json'))
      assert.equal(overflowReport.views[0].page.overflow.hasOverflow, true)
      assert.ok(overflowReport.views[0].page.overflow.by >= 700)
      assert.ok(overflowReport.views[0].page.overflow.offenders.length > 0)

      const tallOut = path.join(work, 'tall')
      const tallRun = await runNode(script, [
        `${server.url}/tall`, '--out', tallOut, '--label', 'tall', '--widths', '1440', '--full', '--height', '2000', '--json',
      ], { cwd: work, env: baseEnv(), timeoutMs: 120_000 })
      assert.equal(tallRun.status, 0, tallRun.stderr)
      const tallReport = await readJsonFile(path.join(tallOut, 'report.json'))
      const view = tallReport.views[0]
      assert.equal(view.full.truncated, true)
      assert.equal(view.full.height, 2000)
      assert.ok(view.full.pageHeight >= 18000)
      assert.ok(tallReport.warnings.some((warning) => /full-page screenshot stopped/.test(warning)))
      const image = await readFile(path.join(tallOut, view.screenshots.full))
      assert.deepEqual(pngSize(image), { width: 1440, height: 2000 })
    } finally {
      await cleanup(work)
    }
  })
})

test('inspect emits reduced-motion emulation and rejects bad input clearly', { skip: browserSkip }, async () => {
  await withServer(async (server) => {
    const work = await tempDir()
    try {
      const out = path.join(work, 'reduce')
      const run = await runNode(script, [
        `${server.url}/basic`, '--out', out, '--label', 'reduce', '--widths', '1440', '--motion', 'reduce', '--json',
      ], { cwd: work, env: baseEnv() })
      assert.equal(run.status, 0, run.stderr)
      const report = await readJsonFile(path.join(out, 'report.json'))
      assert.equal(report.views[0].page.reducedMotion, true)
      assert.equal(report.options.motion, 'reduce')

      const badWidth = await runNode(script, ['https://example.com', '--widths', '50'], { cwd: work, env: baseEnv() })
      assert.equal(badWidth.status, 1)
      assert.match(badWidth.stderr, /Width/)

      const badMotion = await runNode(script, ['https://example.com', '--motion', 'fast'], { cwd: work, env: baseEnv() })
      assert.equal(badMotion.status, 1)
      assert.match(badMotion.stderr, /motion/)

      const badScheme = await runNode(script, ['javascript:alert(1)'], { cwd: work, env: baseEnv() })
      assert.equal(badScheme.status, 1)
      assert.match(badScheme.stderr, /Unsupported URL scheme/)

      const missingBrowser = await runNode(script, [`${server.url}/basic`], {
        cwd: work, env: { DESIGN_CRAFT_BROWSER: path.join(work, 'no-browser-here') },
      })
      assert.equal(missingBrowser.status, 1)
      assert.match(missingBrowser.stderr, /DESIGN_CRAFT_BROWSER/)
    } finally {
      await cleanup(work)
    }
  })
})

test('inspect validates actions files and handles a failing action without crashing', { skip: browserSkip }, async () => {
  await withServer(async (server) => {
    const work = await tempDir()
    try {
      const invalid = path.join(work, 'bad.json')
      await writeFile(invalid, JSON.stringify({ steps: [{ do: 'explode' }] }))
      const bad = await runNode(script, [`${server.url}/basic`, '--out', path.join(work, 'o1'), '--actions', invalid], { cwd: work, env: baseEnv() })
      assert.equal(bad.status, 1)
      assert.match(bad.stderr, /"do" must be one of/)

      const tooMany = path.join(work, 'many.json')
      await writeFile(tooMany, JSON.stringify({ steps: Array.from({ length: 21 }, () => ({ do: 'wait', ms: 1 })) }))
      const many = await runNode(script, [`${server.url}/basic`, '--out', path.join(work, 'o2'), '--actions', tooMany], { cwd: work, env: baseEnv() })
      assert.equal(many.status, 1)
      assert.match(many.stderr, /at most 20 steps/)

      const missingSelector = path.join(work, 'missing.json')
      await writeFile(missingSelector, JSON.stringify({ steps: [{ do: 'click', selector: '#does-not-exist' }, { do: 'wait', ms: 10 }] }))
      const out = path.join(work, 'o3')
      const run = await runNode(script, [
        `${server.url}/basic`, '--out', out, '--widths', '1440', '--actions', missingSelector, '--json',
      ], { cwd: work, env: baseEnv() })
      assert.equal(run.status, 0, run.stderr)
      const report = await readJsonFile(path.join(out, 'report.json'))
      assert.equal(report.views[0].states.length, 1)
      assert.equal(report.views[0].states[0].ok, false)
      assert.match(report.views[0].states[0].error, /not found/)
      assert.ok(report.warnings.some((warning) => /action 1 .* failed/.test(warning)))
    } finally {
      await cleanup(work)
    }
  })
})

test('inspect writes self-ignoring working folders under .design when --out is omitted', { skip: browserSkip }, async () => {
  await withServer(async (server) => {
    const work = await tempDir()
    try {
      const run = await runNode(script, [`${server.url}/basic`, '--widths', '390', '--json'], { cwd: work, env: baseEnv() })
      assert.equal(run.status, 0, run.stderr)
      const summary = JSON.parse(run.stdout)
      // os.tmpdir() can be a symlink on macOS; compare physical paths.
      const realWork = await realpath(work)
      assert.ok((await realpath(summary.report)).startsWith(path.join(realWork, '.design', 'inspect')))
      assert.equal(await readFile(path.join(work, '.design', '.gitignore'), 'utf8'), '*\n')
    } finally {
      await cleanup(work)
    }
  })
})
