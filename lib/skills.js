/**
 * Bundled skill metadata and SKILL.md loading.
 *
 * Each SKILL.md is the single source of truth for its instructions and
 * description. Contract tests keep these entries, the files' frontmatter, and
 * the registered values identical.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const KEBAB = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

export const SKILL_ENTRIES = Object.freeze([
  Object.freeze({
    name: 'design-craft',
    file: 'skills/design-craft/SKILL.md',
    whenToUse: 'Designing, redesigning, critiquing, or polishing websites, landing pages, portfolios, and web app interfaces.',
  }),
  Object.freeze({
    name: 'design-clone',
    file: 'skills/design-clone/SKILL.md',
    whenToUse: 'Rebuilding, migrating, or studying an existing website, capturing its real assets and states, or extracting its design DNA.',
  }),
])

/**
 * Split a SKILL.md document into parsed frontmatter and body.
 * Supports plain scalars and folded/literal block scalars.
 * @param {string} raw File contents.
 * @returns {{ meta: Record<string, string>, body: string }}
 */
export function parseSkillDocument(raw) {
  const text = raw.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n')
  if (!text.startsWith('---\n')) throw new Error('missing opening frontmatter fence')
  const close = text.indexOf('\n---\n', 4)
  if (close === -1) throw new Error('missing closing frontmatter fence')
  const metaText = text.slice(4, close)
  const body = text.slice(close + 5).replace(/^\n+/, '')
  if (!body.trim()) throw new Error('empty skill body')

  const meta = {}
  const lines = metaText.split('\n')
  let index = 0
  while (index < lines.length) {
    const line = lines[index]
    if (!line.trim() || line.trimStart().startsWith('#')) { index += 1; continue }
    const match = /^([A-Za-z0-9_-]+):(?:\s*(.*))?$/.exec(line)
    if (!match) { index += 1; continue }
    const key = match[1]
    let value = (match[2] ?? '').trim()
    if (value === '>' || value === '>-' || value === '|' || value === '|-') {
      const folded = value.startsWith('>')
      const parts = []
      index += 1
      while (index < lines.length) {
        const next = lines[index]
        if (!next.trim()) { parts.push(''); index += 1; continue }
        if (!/^[ \t]/.test(next)) break
        parts.push(next.replace(/^[ \t]+/, ''))
        index += 1
      }
      while (parts.length && parts[parts.length - 1] === '') parts.pop()
      value = folded ? parts.join(' ').replace(/\s+/g, ' ').trim() : parts.join('\n')
    } else {
      const quoted = /^(['"])([\s\S]*)\1$/.exec(value)
      if (quoted) value = quoted[2]
      index += 1
    }
    meta[key] = value
  }
  return { meta, body }
}

/** Validate one parsed skill document against its entry. */
export function buildSkillRegistration(entry, raw, packageRoot) {
  const { meta, body } = parseSkillDocument(raw)
  if (meta.name !== entry.name) {
    throw new Error(`${entry.file}: frontmatter name "${meta.name ?? ''}" does not match "${entry.name}"`)
  }
  if (!KEBAB.test(meta.name)) throw new Error(`${entry.file}: skill name must be kebab-case`)
  const description = (meta.description ?? '').replace(/\s+/g, ' ').trim()
  if (!description) throw new Error(`${entry.file}: frontmatter description is required`)
  return {
    name: entry.name,
    description,
    whenToUse: entry.whenToUse,
    path: join(packageRoot, entry.file),
    content: body,
  }
}

/** Load every bundled skill from the package root. */
export function loadSkills(packageRoot) {
  return SKILL_ENTRIES.map((entry) => {
    const raw = readFileSync(join(packageRoot, entry.file), 'utf8')
    return buildSkillRegistration(entry, raw, packageRoot)
  })
}
