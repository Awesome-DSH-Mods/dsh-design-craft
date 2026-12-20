/**
 * File, output-directory, and content-sniffing helpers.
 */
import { createHash } from 'node:crypto'
import { access, mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises'
import { constants, existsSync } from 'node:fs'
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

export function sha256(data) {
  return createHash('sha256').update(data).digest('hex')
}

export function timestamp() {
  const d = new Date()
  const pad = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`
}

/** Baseline name without its final extension. */
export function basenameNoExt(name) {
  return basename(String(name ?? '')).replace(/\.[a-z0-9]+$/i, '') || 'item'
}

/** URL/file-safe label: lowercase ASCII letters, digits, and hyphens. */
export function slugify(value, fallback = 'site') {
  const slug = String(value ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/^[a-z]+:\/\//, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
    .replace(/-+$/g, '')
  return slug || fallback
}

export function labelFromInput(input) {
  try {
    if (/^[a-z]+:\/\//i.test(input)) {
      const url = new URL(input)
      const atRoot = url.pathname === '/' || url.pathname === ''
      const last = url.pathname.split('/').filter(Boolean).pop()?.replace(/\.[a-z0-9]+$/i, '') || ''
      return slugify(atRoot ? url.hostname : `${url.hostname}-${last}`)
    }
    return slugify(basename(input).replace(/\.[a-z0-9]+$/i, ''))
  } catch {
    return 'site'
  }
}

export async function pathExists(target) {
  try {
    await access(target, constants.F_OK)
    return true
  } catch {
    return false
  }
}

/** True when target resolves inside root (or equals it when allowEqual). */
export function isInside(root, target, { allowEqual = false } = {}) {
  const rel = relative(resolve(root), resolve(target))
  if (rel === '') return allowEqual
  return !!rel && !rel.startsWith('..') && !isAbsolute(rel)
}

/** Resolve a relative asset path under root; throws if it escapes. */
export function safeJoin(root, relativePath) {
  const target = resolve(root, relativePath)
  if (!isInside(root, target)) throw new Error(`Refusing to write outside output directory: ${relativePath}`)
  return target
}

export async function ensureDir(dir) {
  await mkdir(dir, { recursive: true })
  return dir
}

/**
 * Prepare an output directory. Default directories live under
 * `<cwd>/.design/<kind>/<label>`, are made unique, and get a self-ignoring
 * `.design/.gitignore` so the project's own .gitignore is never touched.
 */
export async function prepareOutDir({ out, cwd, kind, label, unique = true }) {
  const designRoot = join(cwd, '.design')
  if (out) {
    const dir = resolve(out)
    await ensureDir(dir)
    if (isInside(designRoot, dir) || dir === designRoot) await ensureDesignGitignore(cwd)
    return { dir, generated: false }
  }
  await ensureDesignGitignore(cwd)
  const slug = slugify(label, 'run')
  const made = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)
  const base = join(designRoot, kind, `${slug}-${made}`)
  let dir = base
  let counter = 2
  while (await pathExists(dir)) {
    dir = `${base}-${counter}`
    counter += 1
  }
  await ensureDir(dir)
  void unique
  return { dir, generated: true }
}

/** Create `<cwd>/.design/.gitignore` containing `*` if absent. */
export async function ensureDesignGitignore(cwd) {
  const designRoot = join(cwd, '.design')
  const file = join(designRoot, '.gitignore')
  try {
    await mkdir(designRoot, { recursive: true })
    if (!existsSync(file)) await writeFile(file, '*\n', 'utf8')
  } catch {
    // A failed gitignore write must not break the tool output.
  }
}

export async function writeFileAtomic(file, data) {
  await ensureDir(dirname(file))
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`
  await writeFile(temp, data)
  await rename(temp, file)
}

export async function writeJson(file, value) {
  await writeFileAtomic(file, `${JSON.stringify(value, null, 2)}\n`)
}

export async function readJson(file) {
  const raw = await readFile(file, 'utf8')
  return JSON.parse(raw)
}

/**
 * Sanitize a filename component for cross-platform writing.
 * Keeps the stem readable and adds no directory parts.
 */
export function sanitizeFilename(name, fallback = 'file') {
  let cleaned = String(name ?? '')
    .replace(/[\\/]+/g, '-')
    .replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '-')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[.-]+|[. -]+$/g, '')
  if (!cleaned) cleaned = fallback
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(cleaned)) cleaned = `_${cleaned}`
  if (cleaned.length > 80) {
    const ext = extname(cleaned).slice(0, 10)
    cleaned = `${cleaned.slice(0, 80 - ext.length)}${ext}`
  }
  return cleaned
}

export function extFromMime(mime) {
  const clean = String(mime ?? '').split(';')[0].trim().toLowerCase()
  const map = {
    'image/png': '.png',
    'image/jpeg': '.jpg',
    'image/webp': '.webp',
    'image/avif': '.avif',
    'image/gif': '.gif',
    'image/svg+xml': '.svg',
    'image/x-icon': '.ico',
    'image/vnd.microsoft.icon': '.ico',
    'font/woff': '.woff',
    'font/woff2': '.woff2',
    'font/ttf': '.ttf',
    'font/otf': '.otf',
    'application/font-woff': '.woff',
    'application/font-woff2': '.woff2',
    'application/x-font-ttf': '.ttf',
    'application/x-font-otf': '.otf',
    'video/mp4': '.mp4',
    'video/webm': '.webm',
    'audio/mpeg': '.mp3',
    'audio/ogg': '.ogg',
    'audio/wav': '.wav',
  }
  return map[clean] ?? ''
}

function startsWith(buffer, bytes) {
  if (buffer.length < bytes.length) return false
  for (let i = 0; i < bytes.length; i += 1) if (buffer[i] !== bytes[i]) return false
  return true
}

function ascii(buffer, start, length) {
  return buffer.subarray(start, start + length).toString('latin1')
}

/**
 * Identify a buffer by magic bytes.
 * @returns {{ kind: 'image'|'font'|'media'|'unknown', mime: string, ext: string } | null}
 */
export function sniffContent(buffer) {
  if (!buffer || buffer.length < 4) return null
  if (startsWith(buffer, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return { kind: 'image', mime: 'image/png', ext: '.png' }
  if (startsWith(buffer, [0xff, 0xd8, 0xff])) return { kind: 'image', mime: 'image/jpeg', ext: '.jpg' }
  if (ascii(buffer, 0, 4) === 'GIF8') return { kind: 'image', mime: 'image/gif', ext: '.gif' }
  if (ascii(buffer, 0, 4) === 'RIFF' && ascii(buffer, 8, 4) === 'WEBP') return { kind: 'image', mime: 'image/webp', ext: '.webp' }
  if (ascii(buffer, 4, 4) === 'ftyp' && /^(avif|avis)$/.test(ascii(buffer, 8, 4))) return { kind: 'image', mime: 'image/avif', ext: '.avif' }
  if (startsWith(buffer, [0x00, 0x00, 0x01, 0x00])) return { kind: 'image', mime: 'image/x-icon', ext: '.ico' }
  if (ascii(buffer, 0, 4) === 'wOFF') return { kind: 'font', mime: 'font/woff', ext: '.woff' }
  if (ascii(buffer, 0, 4) === 'wOF2') return { kind: 'font', mime: 'font/woff2', ext: '.woff2' }
  if (startsWith(buffer, [0x00, 0x01, 0x00, 0x00]) || ascii(buffer, 0, 4) === 'true' || ascii(buffer, 0, 4) === 'typ1') return { kind: 'font', mime: 'font/ttf', ext: '.ttf' }
  if (ascii(buffer, 0, 4) === 'OTTO') return { kind: 'font', mime: 'font/otf', ext: '.otf' }
  if (ascii(buffer, 4, 4) === 'ftyp') {
    const brand = ascii(buffer, 8, 4)
    if (brand.startsWith('M4A')) return { kind: 'media', mime: 'audio/mp4', ext: '.m4a' }
    return { kind: 'media', mime: 'video/mp4', ext: '.mp4' }
  }
  if (startsWith(buffer, [0x1a, 0x45, 0xdf, 0xa3])) return { kind: 'media', mime: 'video/webm', ext: '.webm' }
  if (ascii(buffer, 0, 4) === 'OggS') return { kind: 'media', mime: 'audio/ogg', ext: '.ogg' }
  if (ascii(buffer, 0, 4) === 'fLaC') return { kind: 'media', mime: 'audio/flac', ext: '.flac' }
  if (startsWith(buffer, [0x49, 0x44, 0x33]) || startsWith(buffer, [0xff, 0xfb]) || startsWith(buffer, [0xff, 0xf3])) return { kind: 'media', mime: 'audio/mpeg', ext: '.mp3' }
  const head = buffer.subarray(0, Math.min(buffer.length, 1024)).toString('utf8').replace(/^\uFEFF/, '').trimStart()
  if (head.startsWith('<svg') || (head.startsWith('<?xml') && /<svg[\s>]/i.test(head))) return { kind: 'image', mime: 'image/svg+xml', ext: '.svg' }
  return null
}

/** Format a byte count for short human text. */
export function formatBytes(bytes) {
  if (!Number.isFinite(bytes)) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

/** Stats and readability check. */
export async function fileInfo(file) {
  try {
    const info = await stat(file)
    return { exists: info.isFile(), size: info.size }
  } catch {
    return { exists: false, size: 0 }
  }
}

/** Convert a local file path or URL into a navigable URL. */
export function toNavigableUrl(input) {
  if (/^https?:\/\//i.test(input)) return input
  if (/^file:\/\//i.test(input)) return input
  if (/^[a-z][a-z0-9+.-]*:/i.test(input)) throw new Error(`Unsupported URL scheme: ${input.split(':')[0]}:`)
  return pathToFileURL(resolve(input)).href
}
