/**
 * Advisory design checks for DeepSeek Harness.
 *
 * Two passes, both strictly advisory and local:
 *  - `tools/post-execute`: after a successful file edit, check the edited UI
 *    file and append bounded findings to the tool decision's contexts.
 *  - `agent/turn-stopping`: before the turn closes, re-check the UI files
 *    edited in this session and steer once when new, fixable findings remain.
 *
 * The checker is the same dependency-free static checker the `check` CLI
 * uses. It runs in-process: no child process, browser, or network call is
 * made from a hook event. Every listener swallows its own failures so a
 * check can never block a tool call or fail a turn.
 */
import { isAbsolute, relative, resolve, extname, basename } from 'node:path'
import { checkFiles } from '../scripts/lib/check-core.mjs'
import { DEFAULT_HOOK_CONFIG, hookDisabled } from './config.js'
import { formatAdvisory, hashFinding, modelMessage } from './findings.js'

const EDIT_TOOLS = new Set([
  'write',
  'edit',
  'apply_patch',
  'multi_edit',
  'str_replace_editor',
  'patch',
  'write_file',
  'create_file',
])

const PATCH_TOOLS = new Set(['apply_patch', 'patch'])
const PATH_KEYS = ['file_path', 'path', 'filePath', 'file', 'target_file', 'filename']
const PATCH_KEYS = ['input', 'command', 'patch', 'patchText']
const UI_EXTENSIONS = new Set([
  '.html', '.htm', '.css', '.scss', '.sass', '.less',
  '.jsx', '.tsx', '.vue', '.svelte', '.astro',
])
const IGNORED_SEGMENTS = new Set([
  'node_modules', '.git', '.next', '.nuxt', '.svelte-kit', '.astro',
  'dist', 'build', 'out', 'coverage', 'vendor', '.design', '.impeccable',
  '.cache', '.turbo',
])

const MAX_SESSIONS = 256
const MAX_FILES_PER_SESSION = 200
const MAX_HASHES_PER_SESSION = 200
const MAX_STOP_BUDGET_KEYS = 512
const MAX_STOP_STEERS_PER_SESSION = 6

function parseArguments(value) {
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value)
      return parsed && typeof parsed === 'object' ? parsed : {}
    } catch {
      return {}
    }
  }
  return value && typeof value === 'object' ? value : {}
}

function parsePatchPaths(text) {
  const paths = []
  const pattern = /^\*\*\* (?:Add File|Update File|Move to):[ \t]*(.+?)[ \t]*$/gm
  let match
  while ((match = pattern.exec(text)) !== null) {
    if (match[1]) paths.push(match[1])
  }
  return paths
}

/**
 * Extract edited file paths from one tool call's name and arguments.
 * Returns relative or absolute paths in the order they appear.
 */
export function extractEditedPaths(toolName, rawArguments) {
  if (!EDIT_TOOLS.has(toolName)) return []
  const args = parseArguments(rawArguments)
  if (PATCH_TOOLS.has(toolName)) {
    for (const key of PATCH_KEYS) {
      const value = args[key]
      if (typeof value === 'string' && value.includes('*** ')) return parsePatchPaths(value)
    }
    return []
  }
  for (const key of PATH_KEYS) {
    const value = args[key]
    if (typeof value === 'string' && value.trim()) return [value.trim()]
  }
  return []
}

/** True for file extensions the static UI checker understands. */
export function isUiPath(file) {
  return UI_EXTENSIONS.has(extname(file).toLowerCase())
}

/** True for generated, dependency, or temporary locations. */
export function isIgnoredPath(file) {
  const parts = file.split(/[\\/]+/).filter(Boolean)
  if (parts.some((part) => IGNORED_SEGMENTS.has(part.toLowerCase()))) return true
  const name = basename(file).toLowerCase()
  return name.includes('.min.') || name.endsWith('.d.ts')
}

/** True when file resolves inside cwd (and is not cwd itself). */
export function withinWorkspace(file, cwd) {
  if (!cwd) return false
  const rel = relative(resolve(cwd), resolve(file))
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel)
}

/** Session identifier used to scope dedupe and steering budgets. */
export function sessionIdOf(agent) {
  const id = agent?.session?.id ?? agent?.sessionId ?? agent?.id
  if (id === undefined || id === null) return ''
  return String(id)
}

/** Working directory for the session, preferring DSH's workingDirectory service. */
export function resolveHookCwd(ctx, agent) {
  try {
    const service = ctx?.get?.('workingDirectory', false)
    if (service !== undefined) {
      const current = service?.get?.(agent?.session ?? agent)
      if (typeof current === 'string' && current) return current
    }
  } catch {
    // Fall through to the session header.
  }
  const headerCwd = agent?.session?.header?.cwd ?? agent?.header?.cwd
  return typeof headerCwd === 'string' && headerCwd ? headerCwd : process.cwd()
}

function rememberSession(map, sessionId, value) {
  if (!map.has(sessionId) && map.size >= MAX_SESSIONS) {
    const oldest = map.keys().next().value
    if (oldest !== undefined) map.delete(oldest)
  }
  map.set(sessionId, value)
}

function rememberTouched(touched, sessionId, files) {
  let entry = touched.get(sessionId)
  if (!entry) {
    entry = new Set()
    rememberSession(touched, sessionId, entry)
  }
  for (const file of files) {
    if (entry.size >= MAX_FILES_PER_SESSION) break
    entry.add(file)
  }
}

function rememberedHashes(delivered, sessionId) {
  let hashes = delivered.get(sessionId)
  if (!hashes) {
    hashes = new Set()
    rememberSession(delivered, sessionId, hashes)
  }
  return hashes
}

function markDelivered(delivered, sessionId, hashes) {
  if (!hashes.length) return
  const set = rememberedHashes(delivered, sessionId)
  for (const hash of hashes) {
    if (set.size >= MAX_HASHES_PER_SESSION) {
      const oldest = set.values().next().value
      if (oldest !== undefined) set.delete(oldest)
    }
    set.add(hash)
  }
}

/**
 * Install the advisory hook listeners. Returns a disposer and never throws.
 * @param {any} ctx Host plugin context providing `on`.
 * @param {object} options Normalized hook config from readHookConfig.
 * @param {object} [deps] Test seams: checkFiles, hookDisabled, env, now.
 */
export function installHook(ctx, options = {}, deps = {}) {
  const config = { ...DEFAULT_HOOK_CONFIG, ...options }
  const check = typeof deps.checkFiles === 'function' ? deps.checkFiles : checkFiles
  const disabled = typeof deps.hookDisabled === 'function' ? deps.hookDisabled : hookDisabled
  const env = deps.env ?? process.env

  /** sessionId -> Set<absolute file> */
  const touched = new Map()
  /** sessionId -> Set<finding hash> */
  const delivered = new Map()
  /** `${sessionId}:${turn}` -> steers spent */
  const steers = new Map()
  /** sessionId -> total stop steers spent in this process */
  const stopTotals = new Map()

  const post = async (exec, result, next) => {
    let nextCalled = false
    const proceed = () => {
      if (nextCalled) return Promise.resolve({ kind: 'accept' })
      nextCalled = true
      return next()
    }
    try {
      if (result?.isError === true) return await proceed()
      if (!exec || typeof exec.name !== 'string' || !EDIT_TOOLS.has(exec.name)) return await proceed()
      if (exec.signal?.aborted) return await proceed()

      const agent = exec.agent
      const sessionId = sessionIdOf(agent)
      if (!sessionId) return await proceed()

      const cwd = resolveHookCwd(ctx, agent)
      const rawPaths = extractEditedPaths(exec.name, exec.arguments)
      if (rawPaths.length === 0) return await proceed()

      const files = []
      for (const raw of rawPaths) {
        const absolute = isAbsolute(raw) ? resolve(raw) : resolve(cwd, raw)
        if (!isUiPath(absolute) || isIgnoredPath(absolute) || !withinWorkspace(absolute, cwd)) continue
        if (!files.includes(absolute)) files.push(absolute)
      }
      if (files.length === 0) return await proceed()
      if (await disabled({ cwd, env })) return await proceed()

      const checked = await check(files, { cwd })
      rememberTouched(touched, sessionId, files)
      if (exec.signal?.aborted) return await proceed()

      const seen = rememberedHashes(delivered, sessionId)
      const candidates = (checked.findings ?? []).filter(
        (finding) => finding.severity !== 'info' && !seen.has(hashFinding(finding)),
      )
      if (candidates.length === 0) return await proceed()

      const base = (await proceed()) ?? { kind: 'accept' }
      if (base.kind !== 'accept') return base

      const formatted = formatAdvisory(candidates, {
        cwd,
        maxFindings: config.editMaxFindings,
        maxChars: config.editMaxChars,
        header: 'Automated design checks found issues in the file you just edited.',
      })
      if (!formatted.text) return base
      markDelivered(delivered, sessionId, formatted.shown.map(hashFinding))
      return {
        ...base,
        additionalContexts: [...(base.additionalContexts ?? []), modelMessage(formatted.text)],
      }
    } catch {
      if (nextCalled) return { kind: 'accept' }
      try {
        nextCalled = true
        return await next()
      } catch {
        return { kind: 'accept' }
      }
    }
  }

  const stop = async (payload) => {
    try {
      const agent = payload?.agent
      const sessionId = sessionIdOf(agent)
      if (!sessionId) return
      const entry = touched.get(sessionId)
      if (!entry || entry.size === 0) return
      if (payload?.signal?.aborted) return
      if (typeof agent?.steer !== 'function') return

      const turn = Number.isFinite(payload?.turn) ? payload.turn : 0
      const budgetKey = `${sessionId}:${turn}`
      if ((steers.get(budgetKey) ?? 0) >= config.maxStopSteersPerTurn) return
      if ((stopTotals.get(sessionId) ?? 0) >= MAX_STOP_STEERS_PER_SESSION) return

      const cwd = resolveHookCwd(ctx, agent)
      if (await disabled({ cwd, env })) return

      const files = [...entry].slice(0, MAX_FILES_PER_SESSION)
      const checked = await check(files, { cwd })
      if (payload?.signal?.aborted) return

      const seen = rememberedHashes(delivered, sessionId)
      const candidates = (checked.findings ?? []).filter(
        (finding) => finding.severity !== 'info' && !seen.has(hashFinding(finding)),
      )
      if (candidates.length === 0) return

      const formatted = formatAdvisory(candidates, {
        cwd,
        maxFindings: config.turnMaxFindings,
        maxChars: config.turnMaxChars,
        header: 'Automated design checks found issues in UI files edited this session.',
      })
      if (!formatted.text) return

      markDelivered(delivered, sessionId, formatted.shown.map(hashFinding))
      steers.set(budgetKey, (steers.get(budgetKey) ?? 0) + 1)
      if (steers.size > MAX_STOP_BUDGET_KEYS) {
        const oldest = steers.keys().next().value
        if (oldest !== undefined) steers.delete(oldest)
      }
      rememberSession(stopTotals, sessionId, (stopTotals.get(sessionId) ?? 0) + 1)
      agent.steer(modelMessage(formatted.text))
    } catch {
      // The turn boundary must never fail the turn.
    }
  }

  let disposePost
  let disposeStop
  try {
    disposePost = ctx.on('tools/post-execute', post)
    if (config.stopPass) disposeStop = ctx.on('agent/turn-stopping', stop)
  } catch {
    // Registration failures leave the plugin usable without checks.
  }
  return () => {
    try { if (typeof disposePost === 'function') disposePost() } catch { /* disposed */ }
    try { if (typeof disposeStop === 'function') disposeStop() } catch { /* disposed */ }
  }
}
