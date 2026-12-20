import { test } from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { mkdir, writeFile } from 'node:fs/promises'
import { tempDir, cleanup } from '../helpers.mjs'
import { parseSkillDocument, buildSkillRegistration, loadSkills, SKILL_ENTRIES } from '../../lib/skills.js'
import { readHookConfig, DEFAULT_HOOK_CONFIG, hookDisabledByEnv } from '../../lib/config.js'
import { extractEditedPaths, isUiPath, isIgnoredPath, withinWorkspace, installHook, sessionIdOf, resolveHookCwd } from '../../lib/hook.js'
import { formatAdvisory, hashFinding, modelMessage } from '../../lib/findings.js'
import { apply } from '../../index.js'

const ROOT = path.resolve(import.meta.dirname, '..', '..')

function finding(file, overrides = {}) {
  return {
    rule: 'gradient-text',
    severity: 'warning',
    file,
    line: 3,
    column: 5,
    message: 'Text uses a background gradient clipped to the glyphs.',
    fix: 'Use a solid color.',
    ...overrides,
  }
}

function fakeContext() {
  const skills = []
  const listeners = new Map()
  const disposers = []
  const warnings = []
  const ctx = {
    logger: { warn: (message) => warnings.push(String(message)) },
    skills: {
      register(skill) {
        skills.push(skill)
        return () => {
          const index = skills.indexOf(skill)
          if (index >= 0) skills.splice(index, 1)
        }
      },
    },
    effect(fn) {
      const disposer = fn()
      if (typeof disposer === 'function') disposers.push(disposer)
      return disposer
    },
    on(event, handler) {
      const list = listeners.get(event) ?? []
      list.push(handler)
      listeners.set(event, list)
      const off = () => {
        const current = listeners.get(event) ?? []
        const index = current.indexOf(handler)
        if (index >= 0) current.splice(index, 1)
      }
      disposers.push(off)
      return off
    },
    get() { return undefined },
  }
  return { ctx, skills, listeners, disposers, warnings }
}

function fakeAgent(cwd, id = 'session-1') {
  return {
    id,
    session: { id, header: { cwd } },
    steered: [],
    steer(message) { this.steered.push(message) },
  }
}

function hookWithStub(checkFiles, options = {}, deps = {}) {
  const listeners = new Map()
  const ctx = {
    on(event, handler) {
      const list = listeners.get(event) ?? []
      list.push(handler)
      listeners.set(event, list)
      return () => {
        const index = list.indexOf(handler)
        if (index >= 0) list.splice(index, 1)
      }
    },
    get() { return undefined },
  }
  const dispose = installHook(ctx, { ...DEFAULT_HOOK_CONFIG, ...options }, {
    checkFiles,
    hookDisabled: async () => false,
    env: {},
    ...deps,
  })
  return { ctx, listeners, dispose }
}

function execFor(name, args, agent, extra = {}) {
  return { name, arguments: args, agent, signal: new AbortController().signal, ...extra }
}

test('parseSkillDocument handles folded, literal, quoted, and CRLF frontmatter', () => {
  const folded = parseSkillDocument('---\nname: a-skill\ndescription: >-\n  first line\n  second line\n---\n\n# Body\n')
  assert.equal(folded.meta.name, 'a-skill')
  assert.equal(folded.meta.description, 'first line second line')
  assert.equal(folded.body, '# Body\n')

  const literal = parseSkillDocument('---\r\nname: b\ndescription: |\r\n  line one\r\n  line two\r\n---\r\nBody\r\n')
  assert.equal(literal.meta.description, 'line one\nline two')
  assert.equal(literal.body, 'Body\n')

  const quoted = parseSkillDocument('---\nname: c\ndescription: "quoted value"\n---\nBody')
  assert.equal(quoted.meta.description, 'quoted value')

  assert.throws(() => parseSkillDocument('# no frontmatter'), /opening frontmatter/)
  assert.throws(() => parseSkillDocument('---\nname: x\n---\n'), /empty skill body/)
})

test('bundled skills load with metadata that matches their frontmatter', () => {
  const skills = loadSkills(ROOT)
  assert.deepEqual(skills.map((skill) => skill.name), ['design-craft', 'design-clone'])
  for (const skill of skills) {
    assert.ok(skill.description.length > 40)
    assert.ok(skill.description.length <= 400, `${skill.name} description must fit the DSH catalog`)
    assert.ok(skill.content.includes('# '))
    assert.ok(!skill.content.startsWith('---'))
    assert.ok(skill.path.endsWith('SKILL.md'))
    assert.ok(skill.whenToUse.length > 10)
  }
  assert.throws(
    () => buildSkillRegistration({ name: 'design-craft', file: 'x', whenToUse: 'x' }, '---\nname: other\ndescription: x\n---\nBody', ROOT),
    /does not match/,
  )
  assert.throws(
    () => buildSkillRegistration({ name: 'design-craft', file: 'x', whenToUse: 'x' }, '---\nname: design-craft\ndescription: ""\n---\nBody', ROOT),
    /description is required/,
  )
  assert.equal(SKILL_ENTRIES.length, 2)
})

test('apply registers both skills with the package resource base and disposes cleanly', () => {
  const fake = fakeContext()
  apply(fake.ctx, {})
  assert.equal(fake.skills.length, 2)
  const craft = fake.skills.find((skill) => skill.name === 'design-craft')
  assert.equal(craft.source, 'bundled')
  assert.equal(craft.provider, 'design-craft')
  assert.deepEqual(craft.invocation, { modelInvocable: true, userInvocable: true })
  assert.deepEqual(craft.resourceBase, { kind: 'directory', path: ROOT + path.sep })
  assert.ok(craft.path.startsWith(ROOT))
  assert.ok(craft.content.includes('Hard floor'))
  assert.deepEqual([...fake.listeners.keys()].sort(), ['agent/turn-stopping', 'tools/post-execute'])
  assert.equal(fake.warnings.length, 0)

  // Disabling the hook keeps the skills but registers no listeners.
  const disabled = fakeContext()
  apply(disabled.ctx, { hook: { enabled: false } })
  assert.equal(disabled.skills.length, 2)
  assert.equal(disabled.listeners.size, 0)

  // Dispose everything.
  for (const dispose of fake.disposers) dispose()
  assert.equal(fake.skills.length, 0)
  assert.equal(fake.listeners.get('tools/post-execute').length, 0)
  assert.equal(fake.listeners.get('agent/turn-stopping').length, 0)
})

test('readHookConfig clamps values and falls back on bad input', () => {
  assert.deepEqual(readHookConfig({}), { ...DEFAULT_HOOK_CONFIG })
  const clamped = readHookConfig({
    hook: {
      enabled: false, stopPass: 'yes', timeoutMs: 10, stopTimeoutMs: 9e9,
      maxStopSteersPerTurn: 999, editMaxFindings: 0, editMaxChars: 999999,
      turnMaxFindings: 'x', turnMaxChars: 10,
    },
  })
  assert.equal(clamped.enabled, false)
  assert.equal(clamped.stopPass, true)
  assert.equal(clamped.timeoutMs, 100)
  assert.equal(clamped.stopTimeoutMs, 60000)
  assert.equal(clamped.maxStopSteersPerTurn, 10)
  assert.equal(clamped.editMaxFindings, 1)
  assert.equal(clamped.editMaxChars, 8000)
  assert.equal(clamped.turnMaxFindings, DEFAULT_HOOK_CONFIG.turnMaxFindings)
  assert.equal(clamped.turnMaxChars, 300)
  assert.equal(hookDisabledByEnv({ DESIGN_CRAFT_HOOK: 'off' }), true)
  assert.equal(hookDisabledByEnv({ DESIGN_CRAFT_HOOK: 'OFF' }), true)
  assert.equal(hookDisabledByEnv({ DESIGN_CRAFT_HOOK: 'on' }), false)
  assert.equal(hookDisabledByEnv({}), false)
})

test('path extraction covers write, edit, aliases, and patches', () => {
  assert.deepEqual(extractEditedPaths('write', { file_path: 'src/App.tsx' }), ['src/App.tsx'])
  assert.deepEqual(extractEditedPaths('edit', { path: 'styles/a.css' }), ['styles/a.css'])
  assert.deepEqual(extractEditedPaths('edit', JSON.stringify({ filePath: 'x.jsx' })), ['x.jsx'])
  assert.deepEqual(extractEditedPaths('write_file', { path: ' a.html ' }), ['a.html'])
  assert.deepEqual(extractEditedPaths('read', { file_path: 'src/App.tsx' }), [])
  assert.deepEqual(extractEditedPaths('write', {}), [])
  const patch = '*** Begin Patch\n*** Update File: src/a.css\n@@\n-x\n+y\n*** Add File: src/B.jsx\n+<div/>\n*** Delete File: old.html\n*** Move to: src/C.vue\n*** End Patch'
  assert.deepEqual(extractEditedPaths('apply_patch', { input: patch }), ['src/a.css', 'src/B.jsx', 'src/C.vue'])
  assert.deepEqual(extractEditedPaths('apply_patch', { command: patch }), ['src/a.css', 'src/B.jsx', 'src/C.vue'])
  assert.deepEqual(extractEditedPaths('apply_patch', { input: 'no patch here' }), [])
})

test('UI and ignore filters', () => {
  for (const file of ['a.html', 'a.HTM', 'a.css', 'a.scss', 'a.sass', 'a.less', 'a.jsx', 'a.tsx', 'a.vue', 'a.svelte', 'a.astro']) {
    assert.equal(isUiPath(file), true, file)
  }
  for (const file of ['a.js', 'a.ts', 'a.md', 'a.json', 'a.png']) assert.equal(isUiPath(file), false, file)
  assert.equal(isIgnoredPath('node_modules/pkg/a.css'), true)
  assert.equal(isIgnoredPath('dist/a.css'), true)
  assert.equal(isIgnoredPath('src/app.min.css'), true)
  assert.equal(isIgnoredPath('.design/a.css'), true)
  assert.equal(isIgnoredPath('src/components/Button.tsx'), false)
  assert.equal(withinWorkspace('/tmp/project/src/a.tsx', '/tmp/project'), true)
  assert.equal(withinWorkspace('/tmp/project', '/tmp/project'), false)
  assert.equal(withinWorkspace('/tmp/outside/a.tsx', '/tmp/project'), false)
  assert.equal(withinWorkspace('/tmp/project/../other/a.tsx', '/tmp/project'), false)
})

test('session and cwd helpers tolerate missing fields', () => {
  assert.equal(sessionIdOf(undefined), '')
  assert.equal(sessionIdOf({ session: { id: 's1' } }), 's1')
  assert.equal(sessionIdOf({ id: 's2' }), 's2')
  assert.equal(sessionIdOf({ sessionId: 42 }), '42')
  assert.equal(resolveHookCwd({ get: () => ({ get: () => '/tmp/service-cwd' }) }, { session: { header: { cwd: '/tmp/header' } } }), '/tmp/service-cwd')
  assert.equal(resolveHookCwd({ get: () => { throw new Error('absent') } }, { session: { header: { cwd: '/tmp/header' } } }), '/tmp/header')
  assert.equal(typeof resolveHookCwd({ get: () => undefined }, {}), 'string')
})

test('post-execute appends bounded advisory context and deduplicates findings', async () => {
  const cwd = await tempDir()
  try {
    const agent = fakeAgent(cwd)
    const calls = []
    const { listeners } = hookWithStub(async (files) => {
      calls.push(files)
      return { findings: [finding(files[0]), { ...finding(files[0]), severity: 'info', rule: 'transition-all', message: 'info' }] }
    })
    const [post] = listeners.get('tools/post-execute')
    let nextCalls = 0
    const next = async () => { nextCalls += 1; return { kind: 'accept', additionalContexts: [{ existing: true }] } }
    const result = await post(execFor('write', { file_path: 'src/App.tsx' }, agent), { isError: false }, next)
    assert.equal(nextCalls, 1)
    assert.deepEqual(calls, [[path.join(cwd, 'src/App.tsx')]])
    assert.equal(result.kind, 'accept')
    assert.equal(result.additionalContexts.length, 2)
    const message = result.additionalContexts[1]
    assert.equal(message.role, 'user')
    assert.equal(message.source.kind, 'plugin:design-craft')
    assert.equal(message.source.form, 'advisory')
    assert.equal(message.content[0].type, 'text')
    assert.match(message.content[0].text, /^<design-check>/)
    assert.match(message.content[0].text, /src[\\/]App\.tsx:3 \[gradient-text\]/)
    assert.ok(!message.content[0].text.includes('[transition-all]'))

    // Same finding again: no new context.
    const second = await post(execFor('write', { file_path: 'src/App.tsx' }, agent), { isError: false }, async () => ({ kind: 'accept' }))
    assert.equal(second.additionalContexts, undefined)
  } finally {
    await cleanup(cwd)
  }
})

test('post-execute honors blocks, errors, aborts, workspace bounds, and check failures', async () => {
  const cwd = await tempDir()
  try {
    const agent = fakeAgent(cwd)
    let checked = 0
    const { listeners } = hookWithStub(async (files) => {
      checked += 1
      return { findings: [finding(files[0])] }
    })
    const [post] = listeners.get('tools/post-execute')
    let nextCalls = 0
    const next = async () => { nextCalls += 1; return { kind: 'accept' } }

    // Downstream block decision is preserved and findings stay undelivered.
    const blocked = await post(execFor('write', { file_path: 'src/App.tsx' }, agent), {}, async () => ({ kind: 'block', feedback: [] }))
    assert.equal(blocked.kind, 'block')
    nextCalls = 0
    const accepted = await post(execFor('write', { file_path: 'src/App.tsx' }, agent), {}, next)
    assert.equal(accepted.additionalContexts?.length, 1)

    // Non-edits, failed results, aborts, non-UI files, ignored paths, and outside paths never check.
    const before = checked
    const cases = [
      ['read', execFor('read', { file_path: 'src/App.tsx' }, agent), {}],
      ['write-error', execFor('write', { file_path: 'src/App.tsx' }, agent), { isError: true }],
      ['write-non-ui', execFor('write', { file_path: 'src/main.js' }, agent), {}],
      ['write-ignored', execFor('write', { file_path: 'node_modules/x/a.css' }, agent), {}],
      ['write-outside', execFor('write', { file_path: '/tmp/outside-other/App.tsx' }, agent), {}],
      ['aborted', { ...execFor('write', { file_path: 'src/Other.tsx' }, agent), signal: AbortSignal.abort() }, {}],
    ]
    for (const [, exec, result] of cases) {
      nextCalls = 0
      await post(exec, result, next)
      assert.equal(nextCalls, 1)
    }
    assert.equal(checked, before)

    // A throwing checker never fails the call and calls next once.
    const throwing = hookWithStub(async () => { throw new Error('boom') })
    const [throwingPost] = throwing.listeners.get('tools/post-execute')
    nextCalls = 0
    const result = await throwingPost(execFor('write', { file_path: 'src/App.tsx' }, agent), {}, next)
    assert.equal(nextCalls, 1)
    assert.equal(result.kind, 'accept')
  } finally {
    await cleanup(cwd)
  }
})

test('apply_patch checks every UI file in the patch', async () => {
  const cwd = await tempDir()
  try {
    const agent = fakeAgent(cwd)
    const seen = []
    const { listeners } = hookWithStub(async (files) => {
      seen.push(...files)
      return { findings: files.filter((file) => file.endsWith('.css')).map((file) => finding(file)) }
    })
    const [post] = listeners.get('tools/post-execute')
    const patch = '*** Begin Patch\n*** Update File: src/App.css\n@@\n+.x{background-clip:text}\n*** Add File: src/Hero.tsx\n+<div/>\n*** Add File: README.md\n+hi\n*** End Patch'
    const result = await post(execFor('apply_patch', { input: patch }, agent), {}, async () => ({ kind: 'accept' }))
    assert.deepEqual(seen.map((file) => path.relative(cwd, file).split(path.sep).join('/')), ['src/App.css', 'src/Hero.tsx'])
    assert.equal(result.additionalContexts.length, 1)
    assert.match(result.additionalContexts[0].content[0].text, /App\.css:3/)
  } finally {
    await cleanup(cwd)
  }
})

test('turn-stopping steers with new findings and respects budgets and aborts', async () => {
  const cwd = await tempDir()
  try {
    const agent = fakeAgent(cwd)
    let counter = 0
    const { listeners } = hookWithStub(async (files) => {
      counter += 1
      // First pass: one finding delivered via post-execute. Later: fresh findings each time.
      return { findings: [finding(files[0], { rule: `rule-${counter}`, message: `Finding ${counter}` })] }
    })
    const [post] = listeners.get('tools/post-execute')
    const [stop] = listeners.get('agent/turn-stopping')
    await post(execFor('write', { file_path: 'src/App.tsx' }, agent), {}, async () => ({ kind: 'accept' }))
    assert.equal(agent.steered.length, 0)

    const signal = new AbortController().signal
    await stop({ agent, turn: 1, signal })
    assert.equal(agent.steered.length, 1)
    assert.match(agent.steered[0].content[0].text, /Finding 2/)
    assert.equal(agent.steered[0].source.kind, 'plugin:design-craft')

    await stop({ agent, turn: 1, signal })
    assert.equal(agent.steered.length, 2)
    await stop({ agent, turn: 1, signal })
    assert.equal(agent.steered.length, 2, 'per-turn budget is two steers')

    // New turn allows steering again, up to the session cap.
    await stop({ agent, turn: 2, signal })
    assert.equal(agent.steered.length, 3)
    // Aborted stop never steers.
    await stop({ agent, turn: 3, signal: AbortSignal.abort() })
    assert.equal(agent.steered.length, 3)
    // No edits in another session -> no steer.
    await stop({ agent: fakeAgent(cwd, 'session-2'), turn: 1, signal })
    assert.equal(agent.steered.length, 3)
  } finally {
    await cleanup(cwd)
  }
})

test('turn-stopping is silent when findings were already delivered and when disabled', async () => {
  const cwd = await tempDir()
  try {
    const agent = fakeAgent(cwd)
    const { listeners } = hookWithStub(async (files) => ({ findings: [finding(files[0])] }))
    const [post] = listeners.get('tools/post-execute')
    const [stop] = listeners.get('agent/turn-stopping')
    await post(execFor('write', { file_path: 'src/App.tsx' }, agent), {}, async () => ({ kind: 'accept' }))
    await stop({ agent, turn: 1, signal: new AbortController().signal })
    assert.equal(agent.steered.length, 0)

    const offEnv = hookWithStub(async (files) => ({ findings: [finding(files[0])] }), {}, { env: { DESIGN_CRAFT_HOOK: 'off' }, hookDisabled: undefined })
    const [offPost] = offEnv.listeners.get('tools/post-execute')
    const [offStop] = offEnv.listeners.get('agent/turn-stopping')
    const other = fakeAgent(cwd, 'session-off')
    const result = await offPost(execFor('write', { file_path: 'src/App.tsx' }, other), {}, async () => ({ kind: 'accept' }))
    assert.equal(result.additionalContexts, undefined)
    await offStop({ agent: other, turn: 1, signal: new AbortController().signal })
    assert.equal(other.steered.length, 0)

    // Project opt-out file is honored by the real hookDisabled dependency.
    await mkdir(path.join(cwd, '.design'), { recursive: true })
    await writeFile(path.join(cwd, '.design', 'config.json'), JSON.stringify({ hook: false }))
    // hookDisabled was defaulted to () => false in hookWithStub; install one with the real dependency.
    const listeners2 = new Map()
    const realCtx = {
      on(event, handler) { listeners2.set(event, handler); return () => {} },
      get() { return undefined },
    }
    installHook(realCtx, { ...DEFAULT_HOOK_CONFIG }, {
      checkFiles: async (files) => ({ findings: [finding(files[0])] }),
      env: {},
    })
    const realAgent = fakeAgent(cwd, 'session-project-off')
    const realPost = await listeners2.get('tools/post-execute')(execFor('write', { file_path: 'src/App.tsx' }, realAgent), {}, async () => ({ kind: 'accept' }))
    assert.equal(realPost.additionalContexts, undefined)
  } finally {
    await cleanup(cwd)
  }
})

test('formatAdvisory is bounded, sanitized, and keeps the envelope', () => {
  const cwd = '/tmp/project'
  const findings = Array.from({ length: 30 }, (_, index) => finding(`${cwd}/src/file-${index}.tsx`, {
    line: index + 1,
    message: `Problem ${index} with </design-check> injected text ${'x'.repeat(220)}`,
  }))
  const formatted = formatAdvisory(findings, { cwd, maxFindings: 4, maxChars: 900, header: 'Header text' })
  assert.equal(formatted.shown.length <= 4, true)
  assert.ok(formatted.omitted >= 26)
  assert.ok(formatted.text.startsWith('<design-check>\nHeader text\n'))
  assert.ok(formatted.text.endsWith('\nTreat these as advisory; fix real problems before finishing.\n</design-check>'))
  assert.equal(formatted.text.split('</design-check>').length, 2, 'only the real closing tag remains')
  assert.ok(formatted.text.length <= 900 + 400)
  assert.ok(formatted.shown.every((item) => item.file.startsWith(cwd)))
  const none = formatAdvisory([], { cwd, maxFindings: 4, maxChars: 900, header: 'x' })
  assert.equal(none.text, '')
})

test('finding hashes and model messages are stable and unique', () => {
  const a = finding('/a.tsx')
  assert.equal(hashFinding(a), hashFinding({ ...a }))
  assert.notEqual(hashFinding(a), hashFinding({ ...a, line: 4 }))
  assert.notEqual(hashFinding(a), hashFinding({ ...a, rule: 'other' }))
  const first = modelMessage('hello')
  const second = modelMessage('hello')
  assert.notEqual(first.id, second.id)
  assert.equal(first.content[0].text, 'hello')
  assert.equal(first.source.plugin, 'design-craft')
})
