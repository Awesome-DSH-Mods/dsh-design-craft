/**
 * Headless Chrome/Edge/Chromium launcher over --remote-debugging-pipe.
 *
 * Adapted from Taste Skill's lib/browser.mjs and lib/proc.mjs (MIT,
 * Copyright (c) 2026 Leonxlnx; see NOTICE.md), then changed for this plugin:
 * explicit + environment browser selection, a writable temp fallback, HOME and
 * XDG isolation for the child, opt-in no-sandbox, process-group cleanup, and a
 * smaller API. No TCP debugging port is ever opened.
 */
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const HEADLESS_FLAGS = ['--headless=new', '--no-first-run', '--no-default-browser-check']
const SAFE_FLAGS = [
  '--disable-background-networking',
  '--disable-component-update',
  '--disable-default-apps',
  '--disable-extensions',
  '--disable-sync',
  '--disable-features=Translate,MediaRouter,OptimizationHints,InterestFeedContentSuggestions,AutofillServerCommunication',
  '--password-store=basic',
  '--use-mock-keychain',
  '--hide-scrollbars',
  '--mute-audio',
]
const DEFAULT_CALL_MS = 180_000
const FORBIDDEN_ARGS = /^--(remote-debugging-(port|address)|user-data-dir|remote-allow-origins|headless)\b/

export class BrowserNotFoundError extends Error {
  constructor(message) {
    super(message)
    this.name = 'BrowserNotFoundError'
    this.code = 'BROWSER_NOT_FOUND'
  }
}

function isExecutable(file) {
  try {
    const info = fs.statSync(file)
    if (!info.isFile()) return false
    if (process.platform !== 'win32') fs.accessSync(file, fs.constants.X_OK)
    return true
  } catch {
    return false
  }
}

function searchPath(names) {
  const dirs = (process.env.PATH || process.env.Path || '').split(path.delimiter).filter(Boolean)
  const suffixes = process.platform === 'win32'
    ? (process.env.PATHEXT || '.EXE;.CMD;.BAT').split(';').filter(Boolean)
    : ['']
  for (const dir of dirs) {
    for (const name of names) {
      for (const suffix of suffixes) {
        const candidate = path.join(dir, `${name}${process.platform === 'win32' && !name.toLowerCase().endsWith(suffix.toLowerCase()) ? suffix : ''}`)
        if (isExecutable(candidate)) return candidate
      }
    }
  }
  return null
}

function platformCandidates() {
  const home = os.homedir()
  const pf = process.env.PROGRAMFILES || 'C:\\Program Files'
  const pf86 = process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)'
  const local = process.env.LOCALAPPDATA || ''
  if (process.platform === 'darwin') {
    return [
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
      path.join(home, 'Applications/Google Chrome.app/Contents/MacOS/Google Chrome'),
      path.join(home, 'Applications/Chromium.app/Contents/MacOS/Chromium'),
    ]
  }
  if (process.platform === 'win32') {
    return [
      path.join(pf, 'Google/Chrome/Application/chrome.exe'),
      path.join(pf86, 'Google/Chrome/Application/chrome.exe'),
      local && path.join(local, 'Google/Chrome/Application/chrome.exe'),
      path.join(pf86, 'Microsoft/Edge/Application/msedge.exe'),
      path.join(pf, 'Microsoft/Edge/Application/msedge.exe'),
      path.join(pf, 'BraveSoftware/Brave-Browser/Application/brave.exe'),
    ].filter(Boolean)
  }
  return [
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/snap/bin/chromium',
    '/usr/bin/microsoft-edge',
    '/usr/bin/microsoft-edge-stable',
    '/usr/bin/brave-browser',
  ]
}

/**
 * Find a local Chromium-family browser. Never downloads or installs one.
 * @param {{ explicit?: string, env?: NodeJS.ProcessEnv }} [options]
 */
export function findBrowser(options = {}) {
  const env = options.env ?? process.env
  if (options.explicit) {
    if (!isExecutable(options.explicit)) {
      throw new BrowserNotFoundError(`Browser not found or not executable: ${options.explicit}`)
    }
    return options.explicit
  }
  for (const key of ['DESIGN_CRAFT_BROWSER', 'CHROME_PATH', 'CHROME']) {
    const value = env[key]
    if (value && value.trim()) {
      if (!isExecutable(value.trim())) {
        throw new BrowserNotFoundError(`${key} points to a browser that was not found: ${value}`)
      }
      return value.trim()
    }
  }
  const listed = platformCandidates().find(isExecutable)
  if (listed) return listed
  const fromPath = searchPath(['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'chrome', 'microsoft-edge', 'msedge', 'brave-browser'])
  if (fromPath) return fromPath
  throw new BrowserNotFoundError(
    'No Chrome, Edge, or Chromium browser was found. Install one or set DESIGN_CRAFT_BROWSER to its executable path. The plugin never downloads a browser.',
  )
}

function isWritableDir(dir) {
  try {
    fs.mkdirSync(dir, { recursive: true })
    fs.accessSync(dir, fs.constants.W_OK)
    const probe = fs.mkdtempSync(path.join(dir, 'probe-'))
    fs.rmSync(probe, { recursive: true, force: true })
    return true
  } catch {
    return false
  }
}

/** Resolve a writable temp root: explicit env, OS temp, then workspace fallback. */
export function resolveTempRoot(cwd = process.cwd()) {
  const custom = process.env.DESIGN_CRAFT_TMPDIR
  const candidates = [
    custom && path.resolve(custom),
    os.tmpdir(),
    path.join(cwd, '.design', '.tmp'),
  ].filter(Boolean)
  for (const dir of candidates) {
    if (isWritableDir(dir)) return dir
  }
  throw new Error('No writable temporary directory is available. Set DESIGN_CRAFT_TMPDIR to a writable path.')
}

function removeDir(dir) {
  for (let i = 0; i < 12; i += 1) {
    try { fs.rmSync(dir, { recursive: true, force: true }) } catch { /* still held */ }
    if (!fs.existsSync(dir)) return true
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100)
  }
  return false
}

/** Kill a browser process and its descendants. */
export function killTree(pid) {
  if (!pid) return
  if (process.platform === 'win32') {
    try {
      spawnSync('taskkill', ['/T', '/F', '/PID', String(pid)], { stdio: 'ignore', windowsHide: true, timeout: 8000 })
    } catch { /* gone */ }
    return
  }
  try { process.kill(-pid, 'SIGKILL') } catch { try { process.kill(pid, 'SIGKILL') } catch { /* gone */ } }
}

/**
 * Start a headless browser with an ephemeral profile.
 * @param {{ exe?: string, args?: string[], cwd?: string, noSandbox?: boolean, startTimeoutMs?: number }} [options]
 */
export function startBrowser(options = {}) {
  const exe = options.exe || findBrowser()
  const extra = (options.args || []).map(String)
  if (extra.some((flag) => FORBIDDEN_ARGS.test(flag))) {
    throw new Error('Browser arguments may not set a debugging port, debugger address, profile, origins, or headless mode.')
  }
  const root = resolveTempRoot(options.cwd)
  fs.mkdirSync(path.join(root, 'dsh-design-craft'), { recursive: true })
  const profile = fs.mkdtempSync(path.join(root, 'dsh-design-craft', 'run-'))
  const home = path.join(profile, 'home')
  const configHome = path.join(profile, 'config')
  const cacheHome = path.join(profile, 'cache')
  for (const dir of [home, configHome, cacheHome]) fs.mkdirSync(dir, { recursive: true })

  const flags = [
    ...HEADLESS_FLAGS,
    ...SAFE_FLAGS,
    ...(options.noSandbox ? ['--no-sandbox'] : []),
    ...extra,
    `--user-data-dir=${path.join(profile, 'chrome-profile')}`,
    '--remote-debugging-pipe',
    'about:blank',
  ]
  const env = { ...process.env }
  if (process.platform !== 'win32') {
    env.HOME = home
    env.XDG_CONFIG_HOME = configHome
    env.XDG_CACHE_HOME = cacheHome
  }
  let child
  try {
    child = spawn(exe, flags, {
      env,
      cwd: options.cwd || process.cwd(),
      stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'],
      windowsHide: true,
      detached: process.platform !== 'win32',
    })
  } catch (error) {
    removeDir(profile)
    throw new Error(`Browser failed to start: ${error.message}`)
  }
  // Keep a short tail of stderr-less failures discoverable through exit.
  child.on('error', () => {})

  const toChrome = child.stdio[3]
  const fromChrome = child.stdio[4]
  const pending = new Map()
  const listeners = new Set()
  let nextId = 0
  let readBuffer = ''
  let closed = false
  let closedReason = ''
  let exitCode = null
  let removed = false

  const fail = (reason) => {
    if (closed) return
    closed = true
    closedReason = reason
    for (const request of pending.values()) {
      clearTimeout(request.timer)
      request.resolve({ id: request.id, error: { message: `${request.method}: ${reason}`, closed: true } })
    }
    pending.clear()
  }

  if (fromChrome) fromChrome.setEncoding('utf8')
  fromChrome?.on('data', (chunk) => {
    const parts = (readBuffer + chunk).split('\u0000')
    readBuffer = parts.pop() ?? ''
    for (const raw of parts) {
      if (!raw) continue
      let message
      try { message = JSON.parse(raw) } catch { continue }
      if (message.id && pending.has(message.id)) {
        const request = pending.get(message.id)
        pending.delete(message.id)
        clearTimeout(request.timer)
        request.resolve(message)
        continue
      }
      if (message.method) {
        for (const listener of [...listeners]) {
          try { listener(message) } catch { /* listener fault */ }
        }
      }
    }
  })
  fromChrome?.on('error', () => fail('the browser pipe failed'))
  fromChrome?.on('end', () => fail('the browser closed its pipe'))
  toChrome?.on('error', () => fail('the browser pipe failed'))
  child.once('error', (error) => fail(`the browser did not start: ${error.message}`))
  const exited = new Promise((resolve) => {
    child.once('exit', (code) => {
      exitCode = code ?? -1
      fail('the browser exited')
      resolve()
    })
  })

  const send = (method, params = {}, sessionId, timeoutMs = DEFAULT_CALL_MS) => new Promise((resolve) => {
    if (closed) {
      resolve({ id: 0, error: { message: `${method}: ${closedReason || 'the browser is closed'}`, closed: true } })
      return
    }
    const id = ++nextId
    const timer = setTimeout(() => {
      pending.delete(id)
      resolve({ id, error: { message: `${method}: no answer within ${Math.round(timeoutMs / 1000)}s`, timeout: true } })
    }, timeoutMs > 0 ? timeoutMs : DEFAULT_CALL_MS)
    pending.set(id, { id, method, timer, resolve })
    try {
      const payload = sessionId ? { id, method, params, sessionId } : { id, method, params }
      toChrome.write(JSON.stringify(payload) + '\u0000')
    } catch (error) {
      pending.delete(id)
      clearTimeout(timer)
      resolve({ id, error: { message: `${method}: ${error.message}`, closed: true } })
    }
  })

  const call = async (method, params = {}, sessionId, timeoutMs = 30_000) => {
    const message = await send(method, params, sessionId, timeoutMs)
    if (message.error) {
      const prefix = message.error.timeout || message.error.closed ? '' : `${method}: `
      const error = new Error(`${prefix}${message.error.message}`)
      error.cdp = message.error
      error.method = method
      throw error
    }
    return message.result
  }

  const onEvent = (listener) => {
    listeners.add(listener)
    return () => listeners.delete(listener)
  }

  const waitForExit = async (ms) => {
    if (exitCode !== null) return
    let timer
    try {
      await Promise.race([exited, new Promise((resolve) => { timer = setTimeout(resolve, ms) })])
    } finally {
      clearTimeout(timer)
    }
  }

  const cleanupProfile = () => {
    if (removed) return
    removed = removeDir(profile)
  }

  const onProcessExit = () => {
    if (exitCode === null && child.pid) killTree(child.pid)
    cleanupProfile()
  }
  process.once('exit', onProcessExit)

  const kill = () => {
    if (exitCode === null && child.pid) killTree(child.pid)
    fail('the browser was stopped')
    try { toChrome?.destroy() } catch { /* closed */ }
    try { fromChrome?.destroy() } catch { /* closed */ }
    cleanupProfile()
    process.removeListener('exit', onProcessExit)
  }

  const close = async () => {
    try {
      if (!closed) await send('Browser.close', {}, undefined, 2500)
      await waitForExit(4000)
    } catch { /* fall through to kill */ }
    if (exitCode === null && child.pid) killTree(child.pid)
    await waitForExit(2000)
    fail('the browser is closed')
    try { toChrome?.destroy() } catch { /* closed */ }
    try { fromChrome?.destroy() } catch { /* closed */ }
    cleanupProfile()
    process.removeListener('exit', onProcessExit)
  }

  const startTimeout = options.startTimeoutMs ?? 60_000
  const ready = (async () => {
    const response = await send('Browser.getVersion', {}, undefined, startTimeout)
    if (response.error) {
      kill()
      throw new Error(response.error.timeout
        ? `Chrome did not answer within ${Math.round(startTimeout / 1000)}s.`
        : `Chrome did not start (${response.error.message}).`)
    }
    return response.result
  })()
  ready.catch(() => {})

  return {
    exe,
    pid: child.pid,
    profile,
    ready,
    call,
    send,
    onEvent,
    close,
    kill,
    get closed() { return closed },
  }
}
