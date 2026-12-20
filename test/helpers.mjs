/**
 * Shared test helpers. This file is not a test file; node:test collects only
 * *.test.mjs files under test/.
 */
import { spawn } from 'node:child_process'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { findBrowser } from '../scripts/lib/browser.mjs'

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

let browser
try {
  browser = findBrowser()
} catch {
  browser = null
}

/** Path of a local browser, or null when browser tests must skip. */
export const browserPath = browser

export async function tempDir(prefix = 'design-craft-test-') {
  return mkdtemp(path.join(os.tmpdir(), prefix))
}

export async function cleanup(dir) {
  await rm(dir, { recursive: true, force: true }).catch(() => {})
}

/** Run one of this plugin's scripts or CLIs and collect its result. */
export function runNode(script, args = [], options = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [script, ...args], {
      cwd: options.cwd ?? ROOT,
      env: { ...process.env, ...(options.env ?? {}) },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (chunk) => { stdout += chunk })
    child.stderr.on('data', (chunk) => { stderr += chunk })
    const timer = setTimeout(() => {
      child.kill('SIGKILL')
    }, options.timeoutMs ?? 120_000)
    child.on('error', (error) => {
      clearTimeout(timer)
      resolve({ status: null, stdout, stderr: `${stderr}${error.message}` })
    })
    child.on('close', (status) => {
      clearTimeout(timer)
      resolve({ status, stdout, stderr })
    })
  })
}

export async function readJsonFile(file) {
  return JSON.parse(await readFile(file, 'utf8'))
}

/** Serve in-memory routes from loopback for browser tests. */
export async function fixtureServer(routes) {
  const requests = []
  const server = http.createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1')
    requests.push(url.pathname)
    const route = routes[url.pathname] ?? routes['*']
    if (route === undefined) {
      response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
      response.end('not found')
      return
    }
    if (typeof route === 'function') {
      route(request, response)
      return
    }
    const spec = typeof route === 'string' ? { body: route } : route
    const body = Buffer.isBuffer(spec.body) ? spec.body : Buffer.from(String(spec.body ?? ''), 'utf8')
    response.writeHead(spec.status ?? 200, {
      'Content-Type': spec.type ?? 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Content-Length': body.length,
      ...(spec.headers ?? {}),
    })
    response.end(body)
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const { port } = server.address()
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    async close() {
      await new Promise((resolve) => server.close(resolve))
    },
  }
}

/** Width and height from a PNG buffer, or null if it is not a PNG. */
export function pngSize(buffer) {
  if (!buffer || buffer.length < 24) return null
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
  for (let i = 0; i < signature.length; i += 1) if (buffer[i] !== signature[i]) return null
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) }
}

/** 8x8 PNG used in fixtures. */
export const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAYAAADED76LAAAAFElEQVR4nGP8z8Dwn4EIwESMolGFlCkEAG9wAgH0f0nAAAAAAElFTkSuQmCC',
  'base64',
)

export function htmlPage({ title = 'Fixture', head = '', body = '', lang = 'en', extraHead = '' } = {}) {
  return `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
${extraHead}
<style>
  :root { --ink: #1c1c1e; --paper: #fbf8f2; --action: #7a2e1d; }
  * { box-sizing: border-box; }
  html, body { margin: 0; }
  body { font-family: Georgia, 'Times New Roman', serif; color: var(--ink); background: var(--paper); font-size: 16px; line-height: 1.55; }
  header.site { background: #fff; border-bottom: 1px solid #ded8cc; padding: 14px 24px; display: flex; gap: 16px; align-items: center; }
  header.site nav { display: flex; gap: 14px; }
  main { max-width: 860px; margin: 0 auto; padding: 32px 24px 64px; }
  h1 { font-size: clamp(2rem, 6vw, 3.5rem); line-height: 1.05; margin: 0 0 16px; letter-spacing: -0.02em; }
  h2 { font-size: 1.5rem; margin: 40px 0 12px; }
  p { margin: 0 0 16px; }
  img { max-width: 100%; height: auto; display: block; }
  button { font: inherit; font-size: 1rem; padding: 12px 18px; min-height: 44px; background: var(--action); color: #fff; border: 0; border-radius: 6px; cursor: pointer; }
  a { color: #5a241a; }
  .muted { color: #6b665f; }
  .row { display: flex; gap: 16px; flex-wrap: wrap; align-items: center; }
  @media (max-width: 600px) { header.site { padding: 12px 16px; } main { padding: 24px 16px 48px; } }
  @media (prefers-reduced-motion: no-preference) { a, button { transition: transform 140ms ease-out, background-color 140ms ease-out; } button:hover { transform: translateY(-1px); } }
</style>
${head}
</head>
<body>
${body}
</body>
</html>`
}
