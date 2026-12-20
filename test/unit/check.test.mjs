import { test } from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { writeFile, mkdir } from 'node:fs/promises'
import { checkText, checkFiles, RULES } from '../../scripts/lib/check-core.mjs'
import { tempDir, cleanup, runNode, ROOT } from '../helpers.mjs'

const rules = (file, text) => checkText(file, text).map((finding) => finding.rule)

test('gradient text rule flags clipped gradients and spares normal text', () => {
  assert.deepEqual(rules('a.css', '.title { background: linear-gradient(red, blue); -webkit-background-clip: text; color: transparent; }'), ['gradient-text'])
  assert.deepEqual(rules('a.css', '.title { background-clip: padding-box; }'), [])
  assert.deepEqual(rules('a.html', '<style>.x { background-image: url(a.png); background-clip: text; }</style>'), ['gradient-text'])
  assert.deepEqual(rules('a.html', '<div style="background-clip: text; color: transparent">Hi</div>'), ['gradient-text'])
})

test('focus rule flags removed outlines without replacement', () => {
  assert.ok(rules('a.css', 'button:focus { outline: none; }').includes('focus-outline-removed'))
  assert.ok(rules('a.css', 'button:focus-visible { outline: 0; }').includes('focus-outline-removed'))
  assert.ok(!rules('a.css', 'button:focus-visible { outline: none; box-shadow: 0 0 0 2px #000; }').includes('focus-outline-removed'))
  assert.ok(!rules('a.css', 'button:hover { outline: none; }').includes('focus-outline-removed'))
})

test('viewport zoom rule checks user-scalable and maximum-scale', () => {
  const page = (content) => `<html lang="en"><head><meta name="viewport" content="${content}"></head><body></body></html>`
  assert.ok(rules('a.html', page('width=device-width, initial-scale=1, user-scalable=no')).includes('viewport-blocks-zoom'))
  assert.ok(rules('a.html', page('width=device-width, maximum-scale=1.0')).includes('viewport-blocks-zoom'))
  assert.ok(!rules('a.html', page('width=device-width, initial-scale=1')).includes('viewport-blocks-zoom'))
  assert.ok(!rules('a.html', page('width=device-width, maximum-scale=5')).includes('viewport-blocks-zoom'))
})

test('img alt rule handles JSX, Vue bindings, spreads, and comments', () => {
  assert.ok(rules('a.html', '<img src="a.png">').includes('img-missing-alt'))
  assert.ok(!rules('a.html', '<img src="a.png" alt="">').includes('img-missing-alt'))
  assert.ok(!rules('a.html', '<img src="a.png" alt="A cup">').includes('img-missing-alt'))
  assert.ok(!rules('a.tsx', '<img src={a} {...props} />').includes('img-missing-alt'))
  assert.ok(!rules('a.vue', '<img :alt="label" src="a.png">').includes('img-missing-alt'))
  assert.ok(!rules('a.html', '<!-- <img src="a.png"> -->').includes('img-missing-alt'))
})

test('placeholder copy and comments', () => {
  assert.ok(rules('a.html', '<p>Lorem ipsum dolor sit amet</p>').includes('placeholder-copy'))
  assert.ok(rules('a.html', '<h1>Your headline here</h1>').includes('placeholder-copy'))
  assert.ok(!rules('a.html', '<!-- Lorem ipsum --><p>Real copy</p>').includes('placeholder-copy'))
  assert.ok(!rules('a.css', '.x::before { content: "Your text here"; }').includes('placeholder-copy'))
})

test('dead links and missing lang', () => {
  assert.ok(rules('a.html', '<a href="#">x</a>').includes('dead-link'))
  assert.ok(rules('a.html', '<a href="">x</a>').includes('dead-link'))
  assert.ok(rules('a.html', '<a href="javascript:void(0)">x</a>').includes('dead-link'))
  assert.ok(!rules('a.html', '<a href="/docs">Docs</a>').includes('dead-link'))
  assert.ok(rules('a.html', '<html><body><p>x</p></body></html>').includes('html-missing-lang'))
  assert.ok(!rules('a.html', '<html lang="en"><body></body></html>').includes('html-missing-lang'))
  assert.ok(!rules('a.tsx', '<html><body /></html>').includes('html-missing-lang'))
})

test('info rules and positive tabindex', () => {
  const track = checkText('a.css', '.x { letter-spacing: -0.05em; transition: all .2s; }')
  assert.deepEqual(track.map((f) => f.rule).sort(), ['tight-tracking', 'transition-all'])
  assert.ok(track.every((f) => f.severity === 'info'))
  assert.ok(!rules('a.css', '.x { letter-spacing: -0.02em; transition: opacity .2s; }').length)
  assert.ok(rules('a.html', '<div tabindex="2">x</div>').includes('positive-tabindex'))
  assert.ok(!rules('a.html', '<div tabindex="0">x</div>').includes('positive-tabindex'))
  assert.ok(rules('a.tsx', '<div tabIndex={1}>x</div>').includes('positive-tabindex'))
})

test('findings carry accurate line and column positions', () => {
  const text = '<html lang="en">\n<body>\n  <img src="x.png">\n</body>\n</html>'
  const [finding] = checkText('page.html', text)
  assert.equal(finding.rule, 'img-missing-alt')
  assert.equal(finding.line, 3)
  assert.equal(finding.column, 3)
  assert.equal(finding.severity, 'warning')
  assert.equal(finding.file, 'page.html')
})

test('every declared rule is reachable', () => {
  const samples = {
    'gradient-text': ['a.css', '.x{-webkit-background-clip:text}'],
    'focus-outline-removed': ['a.css', 'a:focus{outline:none}'],
    'viewport-blocks-zoom': ['a.html', '<meta name="viewport" content="user-scalable=no">'],
    'img-missing-alt': ['a.html', '<img src="a.png">'],
    'placeholder-copy': ['a.html', '<p>Lorem ipsum</p>'],
    'dead-link': ['a.html', '<a href="#">x</a>'],
    'html-missing-lang': ['a.html', '<html><body></body></html>'],
    'tight-tracking': ['a.css', '.x{letter-spacing:-0.1em}'],
    'transition-all': ['a.css', '.x{transition:all .2s}'],
    'positive-tabindex': ['a.html', '<div tabindex="3">x</div>'],
  }
  assert.deepEqual(Object.keys(samples).sort(), Object.keys(RULES).sort())
  for (const [rule, [file, text]] of Object.entries(samples)) {
    assert.ok(rules(file, text).includes(rule), `expected ${rule}`)
  }
})

test('checkFiles skips oversized, minified, unknown, and missing files', async () => {
  const dir = await tempDir()
  try {
    await mkdir(path.join(dir, 'sub'), { recursive: true })
    await writeFile(path.join(dir, 'good.html'), '<html lang="en"><body><img src="a.png" alt=""></body></html>')
    await writeFile(path.join(dir, 'bad.html'), '<html><body><img src="x.png"></body></html>')
    await writeFile(path.join(dir, 'app.min.css'), '.x{background-clip:text}')
    await writeFile(path.join(dir, 'notes.txt'), 'not ui')
    await writeFile(path.join(dir, 'big.css'), `.x{color:red}/*${'x'.repeat(600 * 1024)}*/`)
    await writeFile(path.join(dir, 'sub', 'component.tsx'), 'export const A = () => <img src="a.png" />')
    const result = await checkFiles([
      path.join(dir, 'good.html'), path.join(dir, 'bad.html'), path.join(dir, 'app.min.css'),
      path.join(dir, 'notes.txt'), path.join(dir, 'big.css'), path.join(dir, 'sub', 'component.tsx'),
      path.join(dir, 'missing.html'),
    ])
    assert.equal(result.filesChecked, 3)
    const byFile = (name) => result.findings.filter((f) => path.basename(f.file) === name).map((f) => f.rule)
    assert.deepEqual(byFile('good.html'), [])
    assert.deepEqual(byFile('bad.html').sort(), ['html-missing-lang', 'img-missing-alt'])
    assert.deepEqual(byFile('component.tsx'), ['img-missing-alt'])
    assert.ok(result.skipped.some((entry) => entry.reason === 'minified'))
    assert.ok(result.skipped.some((entry) => entry.reason.includes('larger than')))
    assert.ok(result.skipped.some((entry) => entry.reason === 'not a UI source file'))
    assert.ok(result.skipped.some((entry) => entry.reason === 'ENOENT'))
  } finally {
    await cleanup(dir)
  }
})

test('check CLI exits 2 for warnings, 0 for clean or info-only, and returns JSON', async () => {
  const dir = await tempDir()
  try {
    await writeFile(path.join(dir, 'bad.html'), '<html><body><img src="x.png"></body></html>')
    const bad = await runNode(path.join(ROOT, 'scripts/check.mjs'), [dir, '--json'])
    assert.equal(bad.status, 2)
    const parsed = JSON.parse(bad.stdout)
    assert.equal(parsed.ok, false)
    assert.ok(parsed.findings.length >= 2)

    await writeFile(path.join(dir, 'bad.html'), '<html lang="en"><body><img src="x.png" alt=""></body></html>')
    await writeFile(path.join(dir, 'notes.css'), '.x{letter-spacing:-0.1em;transition:all .2s}')
    const clean = await runNode(path.join(ROOT, 'scripts/check.mjs'), [dir, '--json'])
    assert.equal(clean.status, 0)
    const cleanParsed = JSON.parse(clean.stdout)
    assert.equal(cleanParsed.ok, true)
    assert.ok(cleanParsed.findings.every((f) => f.severity === 'info'))

    const help = await runNode(path.join(ROOT, 'scripts/check.mjs'), ['--help'])
    assert.equal(help.status, 0)
    assert.match(help.stdout, /Usage:/)
  } finally {
    await cleanup(dir)
  }
})
