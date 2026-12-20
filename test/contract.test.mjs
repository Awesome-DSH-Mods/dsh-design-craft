import { test } from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { access, readFile, readdir, stat } from 'node:fs/promises'
import { ROOT } from './helpers.mjs'
import { SKILL_ENTRIES, parseSkillDocument } from '../lib/skills.js'

const read = (rel) => readFile(path.join(ROOT, rel), 'utf8')
const exists = async (rel) => { try { await access(path.join(ROOT, rel)); return true } catch { return false } }

async function walk(dir, base = '') {
  const out = []
  for (const entry of await readdir(path.join(dir, base), { withFileTypes: true })) {
    const rel = base ? `${base}/${entry.name}` : entry.name
    if (entry.isDirectory()) out.push(...await walk(dir, rel))
    else if (entry.isFile()) out.push(rel)
  }
  return out
}

test('manifest is a complete Host-only bundle with no runtime dependencies', async () => {
  const manifest = JSON.parse(await read('package.json'))
  assert.equal(manifest.name, 'dsh-design-craft')
  assert.match(manifest.version, /^\d+\.\d+\.\d+$/)
  assert.equal(manifest.type, 'module')
  assert.equal(manifest.license, 'MIT')
  assert.equal(manifest.main, './index.js')
  assert.deepEqual(manifest.exports, {
    '.': './index.js',
    './locale/*.json': './locale/*.json',
    './icon': './icon.svg',
    './cordis.patch.yml': './cordis.patch.yml',
    './package.json': './package.json',
  })
  assert.equal(manifest.dsh?.bundle?.patch, './cordis.patch.yml')
  assert.equal(manifest.engines?.node, '>=22.19.0')
  assert.equal(manifest.engines?.dsh, '^0.3.0-rc.4')
  assert.equal(manifest.dependencies, undefined)
  assert.equal(manifest.devDependencies, undefined)
  assert.equal(manifest.peerDependencies, undefined)
  assert.equal(manifest.bin, undefined)
  for (const required of ['index.js', 'lib', 'cordis.patch.yml', 'locale', 'icon.svg', 'skills', 'references', 'scripts', 'README.md', 'LICENSE', 'NOTICE.md']) {
    assert.ok(manifest.files.includes(required), `files must include ${required}`)
  }
  const scripts = manifest.scripts ?? {}
  assert.equal(scripts.test, 'node --test "test/unit/*.test.mjs" "test/browser/*.test.mjs" test/contract.test.mjs')
  assert.equal(scripts.check, 'node test/contract.test.mjs')
  assert.equal(scripts.install, undefined)
  assert.equal(scripts.postinstall, undefined)
})

test('cordis.patch.yml inserts the plugin row with valid defaults', async () => {
  const patch = await read('cordis.patch.yml')
  assert.match(patch, /^- insert:\s*$/m)
  assert.match(patch, /^\s+- id: dsh-design-craft\s*$/m)
  assert.match(patch, /^\s+name: dsh-design-craft\s*$/m)
  assert.match(patch, /^\s+enabled: true\s*$/m)
  assert.match(patch, /^\s+stopPass: true\s*$/m)
  assert.match(patch, /^\s+maxStopSteersPerTurn: 2\s*$/m)
  assert.ok(!patch.includes('!!js'))
})

test('locales provide sentence-case titles and complete descriptions', async () => {
  for (const locale of ['en', 'zh']) {
    const data = JSON.parse(await read(`locale/${locale}.json`))
    assert.equal(typeof data.meta?.title, 'string')
    assert.equal(typeof data.meta?.description, 'string')
    assert.ok(data.meta.title.length > 2 && data.meta.title.length < 40)
    assert.ok(data.meta.description.length > 120)
    assert.equal(data.meta.detail, undefined, 'README is the detail page; no detail document is declared')
  }
  const en = JSON.parse(await read('locale/en.json'))
  assert.match(en.meta.title, /^[A-Z][^A-Z]+$/, 'title uses sentence case')
  assert.match(en.meta.description, /design-craft/)
  assert.match(en.meta.description, /design-clone/)
  assert.match(en.meta.description, /Chrome/)
  assert.match(en.meta.description, /out of scope/i)
})

test('icon is an original, self-contained 36px SVG within limits', async () => {
  const icon = await read('icon.svg')
  const info = await stat(path.join(ROOT, 'icon.svg'))
  assert.ok(info.size < 256 * 1024)
  assert.match(icon.trim(), /^<svg\b/)
  assert.match(icon, /width="36"/)
  assert.match(icon, /height="36"/)
  assert.match(icon, /viewBox="0 0 36 36"/)
  assert.match(icon, /aria-label="Design craft"/)
  assert.doesNotMatch(icon, /<script\b|\son\w+=|<style\b|<text\b|<image\b|<foreignObject\b|<animate/i)
})

test('skills and their frontmatter match registration entries', async () => {
  assert.deepEqual(SKILL_ENTRIES.map((entry) => entry.name), ['design-craft', 'design-clone'])
  for (const entry of SKILL_ENTRIES) {
    const raw = await read(entry.file)
    const { meta, body } = parseSkillDocument(raw)
    assert.equal(meta.name, entry.name)
    assert.ok(meta.description.length > 80)
    assert.ok(meta.description.length <= 400, `${entry.name}: keep description under the 500-char catalog cap with margin`)
    assert.ok(body.includes('# '), `${entry.name}: body needs a title`)
    assert.ok(body.length > 400, `${entry.name}: body should carry real guidance`)
  }
})

test('every referenced file and script exists, and no reference is orphaned', async () => {
  const skillText = (await Promise.all(SKILL_ENTRIES.map((entry) => read(entry.file)))).join('\n')
  const referencedRefs = new Set()
  for (const match of skillText.matchAll(/references\/[a-z0-9/_-]+\.md/g)) referencedRefs.add(match[0])
  for (const rel of referencedRefs) assert.ok(await exists(rel), `SKILL.md references missing file ${rel}`)
  const refFiles = (await walk(path.join(ROOT, 'references'))).filter((rel) => rel.endsWith('.md')).map((rel) => `references/${rel}`)
  for (const rel of refFiles) assert.ok(referencedRefs.has(rel), `reference file is not routed from any SKILL.md: ${rel}`)

  for (const match of skillText.matchAll(/scripts\/[a-z0-9_-]+\.mjs/g)) {
    assert.ok(await exists(match[0]), `SKILL.md mentions missing script ${match[0]}`)
  }
  const plannedScripts = ['inspect.mjs', 'compare.mjs', 'harvest.mjs', 'check.mjs', 'audit.mjs']
  for (const name of plannedScripts) assert.ok(await exists(`scripts/${name}`), `missing tool scripts/${name}`)
  // Every top-level tool must be routed from a skill or shared tool reference.
  const toolsDoc = await read('references/shared/tools.md')
  for (const name of plannedScripts) assert.ok(skillText.includes(name) || toolsDoc.includes(name), `${name} should be documented`)
})

test('relative markdown links inside references resolve', async () => {
  const files = (await walk(path.join(ROOT, 'references'))).filter((rel) => rel.endsWith('.md'))
  for (const rel of files) {
    const full = path.join(ROOT, 'references', rel)
    const text = await readFile(full, 'utf8')
    for (const match of text.matchAll(/\]\((?!https?:)([^)#]+\.md)(?:#[^)]+)?\)/g)) {
      const target = path.resolve(path.dirname(full), match[1])
      const targetRel = path.relative(ROOT, target).split(path.sep).join('/')
      assert.ok(await exists(targetRel), `${rel} links to missing ${match[1]}`)
    }
  }
})

test('every CLI supports --help and exits 0 without launching a browser', async () => {
  for (const name of ['inspect.mjs', 'compare.mjs', 'harvest.mjs', 'check.mjs', 'audit.mjs']) {
    const result = spawnSync(process.execPath, [path.join(ROOT, 'scripts', name), '--help'], { cwd: ROOT, encoding: 'utf8', timeout: 10_000 })
    assert.equal(result.status, 0, `${name} --help: ${result.stderr}`)
    assert.match(result.stdout, /Usage:/, `${name} help text`)
    assert.ok(result.stdout.length > 300)
    const source = await read(`scripts/${name}`)
    assert.match(source, /^#!\/usr\/bin\/env node/, `${name} shebang`)
  }
})

test('repository contains only intentional top-level entries', async () => {
  const entries = await readdir(ROOT)
  const allowed = new Set([
    '.git', '.github', '.gitignore', 'CHANGELOG.md', 'LICENSE', 'NOTICE.md', 'README.md',
    'cordis.patch.yml', 'icon.svg', 'index.js', 'lib', 'locale', 'package.json',
    'references', 'scripts', 'skills', 'test',
  ])
  for (const entry of entries) assert.ok(allowed.has(entry), `unexpected top-level entry: ${entry}`)
})

test('license, notice, changelog, and README are present and consistent', async () => {
  const license = await read('LICENSE')
  assert.match(license, /MIT License/)
  assert.match(license, /Copyright \(c\) 2026 Harshit Rai/)
  const notice = await read('NOTICE.md')
  assert.match(notice, /Taste Skill/)
  assert.match(notice, /github\.com\/Leonxlnx\/taste-skill/)
  assert.match(notice, /Impeccable/)
  assert.match(notice, /AI Website Cloner Template/)
  assert.match(notice, /web-clone/)
  assert.match(notice, /google-labs-code\/design\.md/)
  const changelog = await read('CHANGELOG.md')
  assert.match(changelog, /## \[1\.0\.0\]/)
  const readme = await read('README.md')
  assert.match(readme, /dsh plugin --profile web add/)
  assert.match(readme, /design-craft/)
  assert.match(readme, /design-clone/)
  assert.match(readme, /DESIGN_CRAFT_BROWSER/)
  assert.match(readme, /Limitations/i)
  assert.ok(!(await exists('docs/DETAIL.md')))
})
