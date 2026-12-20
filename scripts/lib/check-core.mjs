/**
 * Static UI checks shared by `scripts/check.mjs` and the DSH hook.
 *
 * These are high-confidence text rules, not a replacement for looking at the
 * rendered page. Every finding names its rule, severity, file, and position.
 * Rules are documented in references/shared/tools.md.
 */
import { readFile, stat } from 'node:fs/promises'
import { extname, basename } from 'node:path'

export const MAX_FILE_BYTES = 512 * 1024

export const CHECKABLE_EXTENSIONS = Object.freeze(new Set([
  '.html', '.htm', '.css', '.scss', '.sass', '.less',
  '.jsx', '.tsx', '.vue', '.svelte', '.astro',
]))

export const RULES = Object.freeze({
  'gradient-text': 'Text uses a background gradient clipped to the glyphs.',
  'focus-outline-removed': 'Focus styling removes the outline without a visible replacement.',
  'viewport-blocks-zoom': 'The viewport meta tag blocks or limits pinch zoom.',
  'img-missing-alt': '<img> has no alt attribute.',
  'placeholder-copy': 'Placeholder copy is visible in the source.',
  'dead-link': 'A link target is empty or only a placeholder.',
  'html-missing-lang': '<html> has no lang attribute.',
  'tight-tracking': 'Letter spacing is tighter than the safe floor (-0.04em).',
  'transition-all': '"transition: all" animates unrelated properties.',
  'positive-tabindex': 'A positive tabindex overrides the natural focus order.',
})

const CSS_EXTENSIONS = new Set(['.css', '.scss', '.sass', '.less'])
const MARKUP_EXTENSIONS = new Set(['.html', '.htm', '.jsx', '.tsx', '.vue', '.svelte', '.astro'])

const MESSAGES = RULES

function blank(text) {
  return text.replace(/[^\n]/g, ' ')
}

/** Blank comments while preserving offsets and line numbers. */
function stripComments(text) {
  return text.replace(
    /<!--[\s\S]*?-->|\{\s*\/\*[\s\S]*?\*\/\s*\}|\/\*[\s\S]*?\*\//g,
    (match) => blank(match),
  )
}

function locatorFor(text) {
  const starts = [0]
  for (let i = 0; i < text.length; i += 1) {
    if (text.charCodeAt(i) === 10) starts.push(i + 1)
  }
  return (index) => {
    let low = 0
    let high = starts.length - 1
    while (low < high) {
      const mid = (low + high + 1) >> 1
      if (starts[mid] <= index) low = mid
      else high = mid - 1
    }
    return { line: low + 1, column: index - starts[low] + 1 }
  }
}

function makeFinding(locate, file, index, rule, extra = {}) {
  const { line, column } = locate(index)
  return {
    rule,
    severity: extra.severity ?? 'warning',
    file,
    line,
    column,
    message: extra.message ?? MESSAGES[rule],
    ...(extra.fix ? { fix: extra.fix } : {}),
  }
}

/** Check CSS declarations (from a rule block or an inline style attribute). */
function inspectDeclarations(declarations, startOffset, selector, context) {
  const { file, locate, findings, clean } = context
  let cursor = 0
  const blocks = []
  for (const part of declarations.split(';')) {
    const leading = part.length - part.trimStart().length
    const offset = startOffset + cursor + leading
    const trimmed = part.trim()
    if (trimmed) {
      const colon = trimmed.indexOf(':')
      if (colon > 0) {
        blocks.push({ prop: trimmed.slice(0, colon).trim().toLowerCase(), value: trimmed.slice(colon + 1).trim(), offset })
      }
    }
    cursor += part.length + 1
  }

  const outlineNone = blocks.some(({ prop, value }) => prop === 'outline' && /^(none|0(?:px)?|0\s+none)$/i.test(value))
  const focusSelector = /:focus(?:-visible|-within)?\b/.test(selector)
  const hasReplacement = blocks.some(({ prop, value }) => {
    if (prop === 'box-shadow' || prop === 'outline-color' || prop === 'outline-style' || prop === 'outline-width') {
      return value !== '' && !/^none$/i.test(value)
    }
    if (prop === 'border' || prop.startsWith('border-') || prop === 'background' || prop.startsWith('background-') || prop === 'text-decoration' || prop.startsWith('text-decoration-')) {
      return value !== '' && !/^(none|transparent)$/i.test(value)
    }
    return false
  })
  if (focusSelector && outlineNone && !hasReplacement) {
    const hit = blocks.find(({ prop }) => prop === 'outline')
    findings.push(makeFinding(locate, file, hit.offset, 'focus-outline-removed', {
      fix: 'Keep a visible focus indicator with a 2px outline, ring, or equivalent.',
    }))
  }

  for (const { prop, value, offset } of blocks) {
    if ((prop === 'background-clip' || prop === '-webkit-background-clip' || prop === 'background') && /\btext\b/.test(value)) {
      if (prop === 'background' && !/clip\s*:\s*text/.test(value)) continue
      findings.push(makeFinding(locate, file, offset, 'gradient-text', {
        fix: 'Use a solid color, weight, or scale to create emphasis instead of clipping a gradient to text.',
      }))
      break
    }
  }

  for (const { prop, value, offset } of blocks) {
    if (prop === 'letter-spacing') {
      const match = /^(-?\d*\.?\d+)(em|rem)$/i.exec(value)
      if (match && Number(match[1]) < -0.04) {
        findings.push(makeFinding(locate, file, offset, 'tight-tracking', {
          severity: 'info',
          message: `Letter spacing ${value} is tighter than the safe floor (-0.04em).`,
        }))
      }
    }
    if ((prop === 'transition' || prop === 'transition-property' || prop === '-webkit-transition' || prop === '-webkit-transition-property') && /\ball\b/i.test(value)) {
      findings.push(makeFinding(locate, file, offset, 'transition-all', {
        severity: 'info',
        fix: 'Name the animated properties (for example transform, opacity, background-color).',
      }))
    }
  }

  // Avoid unused-variable lint noise in future edits of this file.
  void clean
}

function checkCssSegment(segment, baseOffset, selector, context) {
  const rulePattern = /([^{}]+)\{([^{}]*)\}/g
  let match
  let matched = false
  while ((match = rulePattern.exec(segment)) !== null) {
    matched = true
    const rawSelector = match[1].trim().split('\n').pop().trim()
    const bodyStart = baseOffset + match.index + match[0].indexOf('{') + 1
    const effectiveSelector = selector ?? rawSelector
    inspectDeclarations(match[2], bodyStart, effectiveSelector, context)
  }
  if (!matched && selector === null) {
    // A standalone declaration list (for example from a style attribute).
    inspectDeclarations(segment, baseOffset, '', context)
  }
}

function inlineDeclarations(clean, context) {
  const pattern = /\bstyle\s*=\s*(["'])([\s\S]*?)\1/g
  let match
  while ((match = pattern.exec(clean)) !== null) {
    const body = match[2]
    if (!body.trim()) continue
    const offset = match.index + match[0].indexOf(match[1]) + 1
    inspectDeclarations(body, offset, '', context)
  }
}

function styleBlocks(clean, context) {
  const pattern = /<style\b[^>]*>([\s\S]*?)<\/style>/gi
  let match
  while ((match = pattern.exec(clean)) !== null) {
    const body = match[1]
    const start = match.index + match[0].indexOf('>') + 1
    checkCssSegment(body, start, null, context)
  }
}

function markupRules(clean, ext, context) {
  const { file, locate, findings } = context
  const markup = MARKUP_EXTENSIONS.has(ext) || CSS_EXTENSIONS.has(ext)
  if (!markup) return

  // Viewport zoom restrictions
  const metaPattern = /<meta\b[^>]*>/gi
  let meta
  while ((meta = metaPattern.exec(clean)) !== null) {
    const tag = meta[0]
    if (!/\bname\s*=\s*(?:"viewport"|'viewport'|viewport\b)/i.test(tag)) continue
    const contentMatch = /\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag)
    const content = contentMatch ? (contentMatch[1] ?? contentMatch[2] ?? '') : ''
    const noZoom = /\buser-scalable\s*=\s*(?:no|0)\b/i.test(content)
    const maxMatch = /\bmaximum-scale\s*=\s*([0-9]*\.?[0-9]+)/i.exec(content)
    if (noZoom || (maxMatch && Number(maxMatch[1]) < 2)) {
      findings.push(makeFinding(locate, file, meta.index, 'viewport-blocks-zoom', {
        fix: 'Allow pinch zoom; do not set user-scalable=no or maximum-scale below 2.',
      }))
    }
  }

  // Images without alt
  const imgPattern = /<img\b[\s\S]*?>/gi
  let img
  while ((img = imgPattern.exec(clean)) !== null) {
    const tag = img[0]
    if (/\{\s*\.\.\./.test(tag) || /\bv-bind\s*=/.test(tag)) continue
    if (!/(?:\s|:)alt\s*=/i.test(tag)) {
      findings.push(makeFinding(locate, file, img.index, 'img-missing-alt', {
        fix: 'Describe informative images with alt text; use alt="" only for decorative images.',
      }))
    }
  }

  // Placeholder copy
  for (const pattern of [/\blorem ipsum\b/i, /\byour (?:headline|title|text) here\b/i]) {
    const hit = pattern.exec(clean)
    if (hit) {
      findings.push(makeFinding(locate, file, hit.index, 'placeholder-copy', {
        fix: 'Replace placeholder copy with real content or an explicit, clearly labeled sample.',
      }))
      break
    }
  }

  // Dead links
  const hrefPattern = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')/gi
  let href
  while ((href = hrefPattern.exec(clean)) !== null) {
    const value = (href[1] ?? href[2] ?? '').trim()
    if (value === '' || value === '#' || /^javascript:void\(0\);?$/i.test(value)) {
      findings.push(makeFinding(locate, file, href.index, 'dead-link', {
        fix: 'Give the control a real destination or make it a button with an action.',
      }))
    }
  }

  // Positive tabindex
  const tabPattern = /\btabindex\s*=\s*(?:"([^"]*)"|'([^']*)'|\{\s*(\d+)\s*\})/gi
  let tab
  while ((tab = tabPattern.exec(clean)) !== null) {
    const raw = tab[1] ?? tab[2] ?? tab[3] ?? ''
    const value = Number.parseInt(raw, 10)
    if (Number.isFinite(value) && value > 0) {
      findings.push(makeFinding(locate, file, tab.index, 'positive-tabindex', {
        fix: 'Keep tabindex at 0 or omit it; order the DOM to match the reading order.',
      }))
    }
  }

  // html lang
  if (ext === '.html' || ext === '.htm') {
    const html = /<html\b[^>]*>/i.exec(clean)
    if (html && !/\blang\s*=/i.test(html[0])) {
      findings.push(makeFinding(locate, file, html.index, 'html-missing-lang', {
        fix: 'Set lang on the <html> element to the page language.',
      }))
    }
  }
}

/**
 * Check one file's text.
 * @param {string} file Absolute or display path used in findings.
 * @param {string} text File contents.
 * @returns {Array<object>} findings
 */
export function checkText(file, text) {
  const ext = extname(file).toLowerCase()
  if (!CHECKABLE_EXTENSIONS.has(ext)) return []
  const normalized = String(text).replace(/\r\n/g, '\n')
  const clean = stripComments(normalized)
  const locate = locatorFor(normalized)
  const context = { file, locate, findings: [], clean }

  if (CSS_EXTENSIONS.has(ext)) {
    checkCssSegment(clean, 0, null, context)
  } else {
    styleBlocks(clean, context)
    inlineDeclarations(clean, context)
    markupRules(clean, ext, context)
  }

  const seen = new Set()
  const unique = []
  for (const finding of context.findings) {
    const key = `${finding.rule}:${finding.line}:${finding.column}`
    if (seen.has(key)) continue
    seen.add(key)
    unique.push(finding)
  }
  unique.sort((a, b) => a.line - b.line || a.column - b.column || a.rule.localeCompare(b.rule))
  return unique
}

/**
 * Check files from disk. Unreadable, oversized, minified, or unknown files
 * are reported in `skipped`, never thrown.
 * @param {readonly string[]} files
 * @param {{maxFiles?: number, maxFileBytes?: number, cwd?: string}} [options]
 */
export async function checkFiles(files, options = {}) {
  const maxFiles = Math.min(1000, Math.max(1, options.maxFiles ?? 500))
  const maxBytes = Math.max(1024, options.maxFileBytes ?? MAX_FILE_BYTES)
  const findings = []
  const skipped = []
  const seenPaths = new Set()
  let filesChecked = 0

  for (const file of files) {
    if (filesChecked >= maxFiles) {
      skipped.push({ file, reason: 'file limit reached' })
      continue
    }
    if (seenPaths.has(file)) continue
    seenPaths.add(file)
    const ext = extname(file).toLowerCase()
    if (!CHECKABLE_EXTENSIONS.has(ext)) {
      skipped.push({ file, reason: 'not a UI source file' })
      continue
    }
    if (basename(file).toLowerCase().includes('.min.')) {
      skipped.push({ file, reason: 'minified' })
      continue
    }
    try {
      const info = await stat(file)
      if (!info.isFile()) {
        skipped.push({ file, reason: 'not a file' })
        continue
      }
      if (info.size > maxBytes) {
        skipped.push({ file, reason: `larger than ${maxBytes} bytes` })
        continue
      }
      const text = await readFile(file, 'utf8')
      filesChecked += 1
      findings.push(...checkText(file, text))
    } catch (error) {
      skipped.push({ file, reason: error?.code ?? 'unreadable' })
    }
  }

  return { findings, filesChecked, skipped }
}
