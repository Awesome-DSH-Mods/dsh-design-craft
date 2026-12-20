/**
 * Advisory message formatting for the design-check hook.
 * All output is bounded: limited findings, limited characters per line, and
 * escaped closing tags so quoted source can never break the envelope.
 */
import { createHash, randomUUID } from 'node:crypto'
import { isAbsolute, relative } from 'node:path'

/** Stable identity for one finding within a session. */
export function hashFinding(finding) {
  return createHash('sha1')
    .update([finding.rule, finding.file, finding.line, finding.column, finding.message].join('\u0000'))
    .digest('hex')
}

/** Create a DSH user message carrying advisory plugin context. */
export function modelMessage(text, pluginName = 'design-craft') {
  return {
    role: 'user',
    id: randomUUID(),
    source: { kind: `plugin:${pluginName}`, plugin: pluginName, form: 'advisory' },
    content: [{ type: 'text', text }],
  }
}

function oneLine(value, max) {
  const clean = String(value ?? '').replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim()
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean
}

function displayPath(file, cwd) {
  if (!file) return '(unknown)'
  if (!isAbsolute(file)) return file
  const rel = relative(cwd, file)
  if (rel && !rel.startsWith('..') && !isAbsolute(rel)) return rel
  return file
}

/**
 * Format findings into a bounded advisory block.
 * @param {Array<{rule:string,severity:string,file:string,line:number,message:string,fix?:string}>} findings
 * @param {{cwd:string,maxFindings:number,maxChars:number,header:string}} options
 * @returns {{ text: string, shown: Array, omitted: number }}
 */
export function formatAdvisory(findings, options) {
  const maxFindings = Math.max(1, options.maxFindings | 0)
  const maxChars = Math.max(200, options.maxChars | 0)
  const open = `<design-check>\n${oneLine(options.header, 240)}`
  const footer = 'Treat these as advisory; fix real problems before finishing.\n</design-check>'
  const lines = []
  let used = open.length + footer.length + 4
  let shown = 0
  for (const finding of findings) {
    if (shown >= maxFindings) break
    const line = `${displayPath(finding.file, options.cwd)}:${finding.line ?? 0} [${finding.rule}] ${oneLine(finding.message, 170)}`
    if (used + line.length + 1 > maxChars && shown > 0) break
    const safe = line.replace(/<\//g, '‹/')
    lines.push(safe)
    used += safe.length + 1
    shown += 1
  }
  const omitted = findings.length - shown
  const note = omitted > 0 ? `… ${omitted} more finding${omitted === 1 ? '' : 's'} not shown.` : ''
  const body = [open, ...lines, ...(note ? [note] : []), footer].join('\n')
  return {
    text: shown > 0 ? body : '',
    shown: findings.slice(0, shown),
    omitted,
  }
}
