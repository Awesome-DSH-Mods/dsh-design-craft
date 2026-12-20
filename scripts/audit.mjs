#!/usr/bin/env node
/**
 * audit.mjs: rendered accessibility and robustness checks.
 * Runs a local headless browser, inspects the live DOM at each width, and
 * reports contrast, overflow, alt text, accessible names, labels, headings,
 * zoom restrictions, tiny text, and small targets.
 */
import os from 'node:os'
import path from 'node:path'
import { mkdir } from 'node:fs/promises'
import { parseOptions, widthList, intOption, UsageError, fail } from './lib/cli.mjs'
import {
  writeJson, writeFileAtomic, prepareOutDir, slugify, labelFromInput, toNavigableUrl,
} from './lib/files.mjs'
import { startBrowser } from './lib/browser.mjs'
import { Page, sleep } from './lib/page.mjs'

const HELP = `Usage: node scripts/audit.mjs <url|file> [options]

Opens a page in a local headless browser and checks the rendered DOM at each
requested width. Checks: text contrast, horizontal overflow, image alt text,
accessible names for buttons and links, labels for form controls, heading
outline, main landmark, zoom restrictions, text under 12px, and small targets.

Options:
  --out <dir>        Output directory (default: .design/audit/<label>-<time>)
  --label <name>     Label for reports
  --widths <list>    Comma-separated viewport widths (default: 1440,390)
  --timeout <ms>     Navigation timeout (default 30000)
  --browser <path>   Browser executable (or set DESIGN_CRAFT_BROWSER)
  --no-sandbox       Pass --no-sandbox to Chrome (containers/root only)
  --deadline <sec>   Overall time budget (default 180)
  --json             Print a JSON summary instead of text
  --help             Show this help

Outputs: audit.json, audit.md
Exit codes: 2 error-level findings, 1 failure, 0 warnings only or clean.
`

/**
 * Runs inside the page. Returns findings and counts for one viewport.
 */
function auditPage() {
  const findings = []
  const limits = { contrast: 25, names: 20, labels: 20, alt: 20, tiny: 12, targets: 12, headings: 8, dead: 15 }
  const counters = { contrast: 0, names: 0, labels: 0, alt: 0, tiny: 0, targets: 0, headings: 0, dead: 0, overflow: 0, broken: 0, headingsChecked: 0 }
  const stats = { textNodesChecked: 0, contrastSkippedOnImages: 0, elementsSampled: 0, iframesSkipped: 0, shadowRootsSkipped: 0 }
  const seen = new Set()
  const norm = (value, max = 120) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
  const add = (rule, severity, message, extra = {}) => {
    const key = `${rule}|${extra.selector || ''}|${message}`
    if (seen.has(key)) return
    seen.add(key)
    findings.push({ rule, severity, message, ...extra })
  }
  const selectorOf = (el) => {
    if (!el || !el.tagName) return ''
    let out = el.tagName.toLowerCase()
    if (el.id) out += `#${norm(el.id, 40)}`
    const cls = typeof el.className === 'string' ? el.className.trim() : (el.getAttribute?.('class') || '')
    if (cls) out += `.${cls.split(/\s+/).slice(0, 2).join('.')}`
    return out.slice(0, 100)
  }
  const visible = (el) => {
    if (!el) return false
    const rect = el.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return false
    const style = getComputedStyle(el)
    return style.display !== 'none' && style.visibility !== 'hidden' && Number(style.opacity) > 0.05
  }

  // Color parsing via canvas normalization (handles rgb, hex, hsl, oklch, named).
  const canvas = document.createElement('canvas')
  canvas.width = 1
  canvas.height = 1
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  const parseColor = (value) => {
    if (!value) return null
    const input = String(value).trim()
    if (!input || input === 'transparent') return { r: 0, g: 0, b: 0, a: 0 }
    ctx.fillStyle = '#010203'
    ctx.fillStyle = input
    const normalized = ctx.fillStyle
    if (normalized === '#010203' && !/(^#010203|rgb\(1,\s*2,\s*3\))/i.test(input)) return null
    let match = /^#([0-9a-f]{6})$/i.exec(normalized)
    if (match) {
      const n = parseInt(match[1], 16)
      return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255, a: 1 }
    }
    match = /^#([0-9a-f]{3})$/i.exec(normalized)
    if (match) {
      const [r, g, b] = match[1].split('').map((c) => parseInt(c + c, 16))
      return { r, g, b, a: 1 }
    }
    match = /^rgba?\(([^)]+)\)$/i.exec(normalized)
    if (match) {
      const parts = match[1].split(/[\s,/]+/).filter(Boolean).map(Number)
      if (parts.length >= 3 && parts.slice(0, 3).every(Number.isFinite)) {
        return { r: parts[0], g: parts[1], b: parts[2], a: parts.length > 3 ? Math.max(0, Math.min(1, parts[3])) : 1 }
      }
    }
    return null
  }
  const composite = (top, bottom) => ({
    r: top.r * top.a + bottom.r * (1 - top.a),
    g: top.g * top.a + bottom.g * (1 - top.a),
    b: top.b * top.a + bottom.b * (1 - top.a),
    a: 1,
  })
  const channel = (value) => {
    const s = Math.max(0, Math.min(1, value / 255))
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }
  const luminance = (c) => 0.2126 * channel(c.r) + 0.7152 * channel(c.g) + 0.0722 * channel(c.b)
  const ratio = (a, b) => {
    const la = luminance(a), lb = luminance(b)
    return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)
  }
  const hex = (c) => `#${[c.r, c.g, c.b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`

  // Effective background behind an element; null when a background image is involved.
  const backgroundBehind = (el) => {
    const layers = []
    let node = el
    while (node && node.nodeType === 1) {
      const style = getComputedStyle(node)
      if (style.backgroundImage && style.backgroundImage !== 'none') return null
      const bg = parseColor(style.backgroundColor)
      if (bg && bg.a > 0) layers.push(bg)
      node = node.parentElement
    }
    let result = { r: 255, g: 255, b: 255, a: 1 }
    for (const layer of layers.reverse()) result = composite(layer, result)
    return result
  }

  const html = document.documentElement
  const clientWidth = html.clientWidth

  // 1. Text contrast, tiny text, and text-node stats.
  const walker = document.createTreeWalker(document.body || html, NodeFilter.SHOW_TEXT)
  let textNode
  let overflowTextBudget = 0
  while ((textNode = walker.nextNode()) && overflowTextBudget < 2500) {
    const raw = textNode.nodeValue
    if (!raw || !raw.trim()) continue
    const parent = textNode.parentElement
    if (!parent) continue
    const tag = parent.tagName
    if (['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'TITLE', 'OPTION'].includes(tag)) continue
    if (!visible(parent)) continue
    const range = document.createRange()
    range.selectNodeContents(textNode)
    const rects = Array.from(range.getClientRects()).filter((rect) => rect.width > 0 && rect.height > 0)
    if (rects.length === 0) continue
    overflowTextBudget += 1
    stats.textNodesChecked += 1
    const style = getComputedStyle(parent)
    const fontSize = parseFloat(style.fontSize) || 16
    const fontWeight = Number(style.fontWeight) || 400
    if (fontSize < 12 && counters.tiny < limits.tiny) {
      counters.tiny += 1
      add('tiny-text', 'warning', `Visible text is ${fontSize.toFixed(1)}px, below the 12px floor.`, {
        selector: selectorOf(parent), evidence: JSON.stringify(norm(raw, 40)),
      })
    }
    if (counters.contrast >= limits.contrast) continue
    const fg = parseColor(style.color)
    if (!fg) continue
    const bg = backgroundBehind(parent)
    if (!bg) { stats.contrastSkippedOnImages += 1; continue }
    const effectiveFg = composite(fg, bg)
    const contrast = ratio(effectiveFg, bg)
    const large = fontSize >= 24 || (fontSize >= 18.66 && fontWeight >= 700)
    const required = large ? 3 : 4.5
    if (contrast + 0.01 < required) {
      counters.contrast += 1
      add('contrast', 'error', `Text contrast is ${contrast.toFixed(2)}:1, below the required ${required}:1 for ${large ? 'large' : 'normal'} text.`, {
        selector: selectorOf(parent),
        evidence: JSON.stringify({ text: norm(raw, 40), color: hex(effectiveFg), background: hex(bg), fontSize, fontWeight }),
      })
    }
  }
  if (stats.textNodesChecked >= 2500) add('contrast', 'info', 'Text-node scan stopped after 2500 visible nodes; later text was not checked.')

  // 2. Horizontal overflow.
  if (html.scrollWidth > clientWidth + 1) {
    const offenders = []
    for (const el of Array.from(document.body?.querySelectorAll('*') || []).slice(0, 2000)) {
      if (offenders.length >= 6) break
      if (!visible(el)) continue
      const rect = el.getBoundingClientRect()
      if (rect.right > clientWidth + 1) {
        const selector = selectorOf(el)
        if (!offenders.some((entry) => entry.selector === selector)) offenders.push({ selector, overflow: Math.round(rect.right - clientWidth) })
      }
    }
    add('overflow', 'error', `The document is ${html.scrollWidth - clientWidth}px wider than the viewport (${html.scrollWidth}px vs ${clientWidth}px).`, {
      evidence: JSON.stringify({ scrollWidth: html.scrollWidth, clientWidth, offenders }),
    })
  }

  // 3. Images.
  for (const img of Array.from(document.images)) {
    if (!visible(img)) continue
    if (!img.complete || img.naturalWidth === 0) {
      if (counters.broken < limits.alt) {
        counters.broken += 1
        add('broken-image', 'error', 'An image failed to load or is empty.', { selector: selectorOf(img), evidence: JSON.stringify(norm(img.currentSrc || img.src, 100)) })
      }
    }
    if (!img.hasAttribute('alt') && counters.alt < limits.alt) {
      counters.alt += 1
      add('missing-alt', 'error', 'An image has no alt attribute. Use descriptive alt text, or alt="" when decorative.', {
        selector: selectorOf(img), evidence: JSON.stringify(norm(img.currentSrc || img.src, 100)),
      })
    }
  }

  // Accessible names.
  const textName = (el) => {
    const aria = el.getAttribute('aria-label')
    if (aria && aria.trim()) return aria.trim()
    const labelledby = el.getAttribute('aria-labelledby')
    if (labelledby) {
      const text = labelledby.split(/\s+/).map((id) => document.getElementById(id)?.textContent || '').join(' ').trim()
      if (text) return text
    }
    const title = el.getAttribute('title')
    if (title && title.trim()) return title.trim()
    if (el.tagName === 'INPUT') {
      const type = el.getAttribute('type') || ''
      if (['button', 'submit', 'reset'].includes(type)) return (el.value || type).trim()
      if (type === 'image') return (el.getAttribute('alt') || '').trim()
    }
    const content = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim()
    if (content) return content
    for (const img of Array.from(el.querySelectorAll('img[alt]'))) {
      const alt = img.getAttribute('alt').trim()
      if (alt) return alt
    }
    for (const svg of Array.from(el.querySelectorAll('svg'))) {
      const label = svg.getAttribute('aria-label') || svg.querySelector('title')?.textContent
      if (label && label.trim()) return label.trim()
    }
    return ''
  }
  const controls = Array.from(document.querySelectorAll('button, a[href], [role="button"], [role="link"], input[type="button"], input[type="submit"], input[type="reset"], input[type="image"]'))
  for (const el of controls) {
    if (!visible(el)) continue
    if (el.disabled) continue
    if (!textName(el) && counters.names < limits.names) {
      counters.names += 1
      add('missing-name', 'error', 'An interactive control has no accessible name.', { selector: selectorOf(el) })
    }
    if (el.tagName === 'A') {
      const href = (el.getAttribute('href') || '').trim()
      if ((href === '' || href === '#' || /^javascript:/i.test(href)) && counters.dead < limits.dead) {
        counters.dead += 1
        add('dead-link', 'warning', `Link target "${href || '(empty)'}" is a placeholder.`, { selector: selectorOf(el) })
      }
    }
  }

  // Form labels.
  const fields = Array.from(document.querySelectorAll('input:not([type="hidden"]):not([type="button"]):not([type="submit"]):not([type="reset"]):not([type="image"]), select, textarea'))
  for (const el of fields) {
    if (!visible(el)) continue
    const labelled = (el.labels && el.labels.length > 0) || (el.getAttribute('aria-label') || '').trim() || (el.getAttribute('aria-labelledby') || '').trim() || (el.getAttribute('title') || '').trim()
    if (!labelled && counters.labels < limits.labels) {
      counters.labels += 1
      add('missing-label', 'error', 'A form control has no label (placeholder text is not a label).', { selector: selectorOf(el) })
    }
  }

  // Headings.
  const headings = []
  for (const el of Array.from(document.querySelectorAll('h1, h2, h3, h4, h5, h6'))) {
    if (!visible(el)) continue
    headings.push({ level: Number(el.tagName.slice(1)), text: norm(el.innerText || el.textContent || '', 60), selector: selectorOf(el) })
  }
  stats.headingsChecked = headings.length
  const h1Count = headings.filter((h) => h.level === 1).length
  if (headings.length > 0 && h1Count === 0) add('heading-order', 'warning', 'No visible h1 was found.', {})
  if (h1Count > 1) add('heading-order', 'warning', `Found ${h1Count} visible h1 elements on one page.`, {})
  let previous = null
  for (const heading of headings) {
    if (previous && heading.level - previous > 1 && counters.headings < limits.headings) {
      counters.headings += 1
      add('heading-order', 'warning', `Heading level jumps from h${previous} to h${heading.level}.`, {
        selector: heading.selector, evidence: JSON.stringify(heading.text),
      })
    }
    previous = heading.level
  }

  // Landmark, zoom, language, title.
  if ((document.body?.innerText || '').trim().length > 0 && !document.querySelector('main, [role="main"]')) {
    add('landmark', 'warning', 'No main landmark was found for the primary content.')
  }
  const viewportMeta = document.querySelector('meta[name="viewport"]')?.getAttribute('content') || ''
  const maxScale = /maximum-scale\s*=\s*([0-9.]+)/i.exec(viewportMeta)
  if (/user-scalable\s*=\s*(no|0)\b/i.test(viewportMeta) || (maxScale && Number(maxScale[1]) < 2)) {
    add('zoom-blocked', 'error', 'The viewport meta tag blocks or limits pinch zoom.', { evidence: JSON.stringify(norm(viewportMeta, 100)) })
  }
  if (!html.getAttribute('lang')) add('missing-lang', 'warning', 'The <html> element has no lang attribute.')
  if (!document.title || !document.title.trim()) add('missing-title', 'warning', 'The document has no title.')

  // Small tap targets (inline links in paragraphs are exempt).
  for (const el of controls) {
    if (!visible(el) || el.disabled) continue
    if (el.tagName === 'A' && el.closest('p, li, span')) continue
    const rect = el.getBoundingClientRect()
    if ((rect.width < 24 || rect.height < 24) && counters.targets < limits.targets) {
      counters.targets += 1
      add('small-target', 'warning', `Interactive target is ${Math.round(rect.width)}×${Math.round(rect.height)}px, below 24×24px.`, {
        selector: selectorOf(el),
      })
    }
  }

  stats.elementsSampled = Math.min(2000, document.querySelectorAll('*').length)
  stats.iframesSkipped = document.querySelectorAll('iframe').length
  for (const el of Array.from(document.querySelectorAll('*')).slice(0, 2000)) if (el.shadowRoot) stats.shadowRootsSkipped += 1
  return { findings, stats, headingCount: headings.length }
}

function renderMarkdown(report) {
  const lines = [`# Rendered audit: ${report.label}`, '']
  lines.push(`- Source: ${report.source.input}`)
  lines.push(`- Final URL: ${report.source.finalUrl}`)
  lines.push(`- Captured: ${report.generatedAt}`)
  lines.push(`- Findings: ${report.summary.errors} errors, ${report.summary.warnings} warnings, ${report.summary.info} info across ${report.views.length} viewport(s)`)
  lines.push('')
  lines.push('| Severity | Rule | Viewport | Message | Evidence |')
  lines.push('| --- | --- | --- | --- | --- |')
  for (const finding of report.findings.slice(0, 200)) {
    const evidence = [finding.selector, finding.evidence].filter(Boolean).join(' ').replace(/\|/g, '\\|')
    lines.push(`| ${finding.severity} | ${finding.rule} | ${finding.width}px | ${finding.message.replace(/\|/g, '\\|')} | ${evidence.replace(/\n/g, ' ')} |`)
  }
  lines.push('')
  lines.push('Contrast applies WCAG AA thresholds (4.5:1 normal, 3:1 large). Text over background images or gradients is skipped rather than guessed. Iframes, closed shadow roots, canvas content, and CSS states not shown in the DOM are not checked. Automated findings are a floor, not a design review.')
  if (report.errors.length) {
    lines.push('', '## Failed views')
    for (const error of report.errors) lines.push(`- ${error.width ? `${error.width}px: ` : ''}${error.message}`)
  }
  return `${lines.join('\n')}\n`
}

async function run() {
  const { options, positionals } = parseOptions(process.argv.slice(2), {
    flags: ['json', 'no-sandbox'],
    values: ['out', 'label', 'widths', 'timeout', 'browser', 'deadline'],
  })
  if (options.help) {
    process.stdout.write(HELP)
    return
  }
  if (positionals.length !== 1) throw new UsageError('Name exactly one URL or file path. Try --help.')
  const input = positionals[0]
  const url = toNavigableUrl(input)
  const widths = widthList(options.widths)
  const timeoutMs = intOption(options.timeout, '--timeout', { fallback: 30_000, min: 1000, max: 120_000 })
  const deadlineSec = intOption(options.deadline, '--deadline', { fallback: 180, min: 10, max: 600 })
  const label = slugify(options.label ?? labelFromInput(input))
  const cwd = process.cwd()
  const { dir: outDir } = await prepareOutDir({ out: options.out, cwd, kind: 'audit', label })
  await mkdir(outDir, { recursive: true })

  const report = {
    schemaVersion: 1,
    generator: 'dsh-design-craft audit',
    generatedAt: new Date().toISOString(),
    label,
    source: { input, finalUrl: '', title: '' },
    environment: { node: process.version, platform: `${os.platform()} ${os.release()}`, browser: '', browserProduct: '' },
    views: [],
    findings: [],
    errors: [],
    summary: { errors: 0, warnings: 0, info: 0 },
  }

  let browser = null
  let timer = null
  browser = startBrowser({ exe: options.browser, cwd, noSandbox: Boolean(options.noSandbox) })
  try {
    timer = setTimeout(() => {
      process.stderr.write(`audit: deadline of ${deadlineSec}s exceeded\n`)
      try { browser?.kill() } catch { /* exiting */ }
      process.exit(1)
    }, deadlineSec * 1000)
    timer.unref?.()
    const version = await browser.ready
    report.environment.browser = browser.exe
    report.environment.browserProduct = version?.product || ''
    for (const width of widths) {
      let page = null
      try {
        page = await Page.open(browser)
        await page.setViewport({ width, height: 900, scale: 1, mobile: width <= 600 })
        await page.navigate(url, { timeoutMs, idleTimeoutMs: 6000, waitMs: 600 })
        const result = await page.evaluate(auditPage)
        const view = { width, pageUrl: '', title: '', stats: result.stats, headingCount: result.headingCount, diagnostics: page.diagnostics() }
        const state = await page.state()
        view.pageUrl = state.url
        view.title = state.title
        if (!report.source.finalUrl) {
          report.source.finalUrl = state.url
          report.source.title = state.title
        }
        for (const finding of result.findings) report.findings.push({ width, ...finding })
        report.views.push(view)
      } catch (error) {
        report.errors.push({ width, message: String(error?.message || error).slice(0, 300) })
      } finally {
        if (page) await page.close().catch(() => {})
      }
    }
  } catch (error) {
    report.errors.push({ width: null, message: String(error?.message || error).slice(0, 300) })
  } finally {
    if (timer) clearTimeout(timer)
    if (browser) { try { await browser.close() } catch { try { browser.kill() } catch { /* gone */ } } }
  }

  const order = { error: 0, warning: 1, info: 2 }
  report.findings.sort((a, b) => (order[a.severity] ?? 9) - (order[b.severity] ?? 9) || a.width - b.width || a.rule.localeCompare(b.rule))
  for (const finding of report.findings) {
    if (finding.severity === 'error') report.summary.errors += 1
    else if (finding.severity === 'warning') report.summary.warnings += 1
    else report.summary.info += 1
  }
  await writeJson(path.join(outDir, 'audit.json'), report)
  await writeFileAtomic(path.join(outDir, 'audit.md'), renderMarkdown(report))
  const failedViews = report.errors.length > 0
  const failed = report.views.length === 0 || failedViews
  const exitCode = report.summary.errors > 0 ? 2 : failed ? 1 : 0

  if (options.json) {
    process.stdout.write(`${JSON.stringify({
      ok: exitCode === 0,
      report: path.join(outDir, 'audit.json'),
      summary: report.summary,
      views: report.views.map((view) => ({ width: view.width, pageUrl: view.pageUrl, stats: view.stats })),
      findings: report.findings.map((finding) => ({ width: finding.width, rule: finding.rule, severity: finding.severity, message: finding.message, selector: finding.selector })),
      errors: report.errors,
    }, null, 2)}\n`)
  } else {
    const lines = [`audit: ${report.summary.errors} error(s), ${report.summary.warnings} warning(s), ${report.summary.info} info`]
    lines.push(`report: ${path.join(outDir, 'audit.json')}`)
    for (const finding of report.findings.slice(0, 25)) {
      lines.push(`- ${finding.width}px ${finding.severity} [${finding.rule}] ${finding.message}${finding.selector ? ` (${finding.selector})` : ''}`)
    }
    if (report.findings.length > 25) lines.push(`  … ${report.findings.length - 25} more in the report`)
    for (const error of report.errors) lines.push(`error${error.width ? ` (${error.width}px)` : ''}: ${error.message}`)
    process.stdout.write(`${lines.join('\n')}\n`)
  }
  process.exitCode = exitCode
}

run().catch((error) => fail(error, 'design-craft audit'))
