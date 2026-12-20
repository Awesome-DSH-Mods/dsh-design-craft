#!/usr/bin/env node
/**
 * check.mjs: static, high-confidence UI checks for markup and style files.
 * Exit codes: 0 clean (info-only prints without failing), 2 warnings/errors,
 * 1 tool or usage failure.
 */
import { readdir, stat } from 'node:fs/promises'
import { extname, resolve, basename } from 'node:path'
import { parseOptions, UsageError, fail } from './lib/cli.mjs'
import { CHECKABLE_EXTENSIONS, RULES, checkFiles } from './lib/check-core.mjs'

const HELP = `Usage: node scripts/check.mjs <file-or-dir...> [--json] [--quiet]

Static checks for UI source files (HTML, CSS/SCSS/Sass/Less, JSX/TSX, Vue,
Svelte, Astro). Findings are advisory and limited to high-confidence rules:
  ${Object.keys(RULES).join(', ')}

Options:
  --json     Print the JSON result instead of text.
  --quiet    Print nothing; use the exit code only.
  --help     Show this help.

Exit codes:
  0  No warnings or errors (info findings may exist)
  2  At least one warning or error finding
  1  Usage or tool failure
`

const IGNORED_DIRS = new Set([
  'node_modules', '.git', '.next', '.nuxt', '.svelte-kit', '.astro', 'dist',
  'build', 'out', 'coverage', 'vendor', '.design', '.impeccable', '.cache',
])

async function collectPaths(inputs) {
  const files = []
  for (const input of inputs) {
    const full = resolve(input)
    let info
    try { info = await stat(full) } catch { throw new UsageError(`Path not found: ${input}`) }
    if (info.isFile()) {
      if (CHECKABLE_EXTENSIONS.has(extname(full).toLowerCase())) files.push(full)
      continue
    }
    if (!info.isDirectory()) continue
    const stack = [full]
    while (stack.length && files.length < 500) {
      const dir = stack.pop()
      let entries
      try { entries = await readdir(dir, { withFileTypes: true }) } catch { continue }
      for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
        if (files.length >= 500) break
        const child = resolve(dir, entry.name)
        if (entry.isDirectory()) {
          if (!IGNORED_DIRS.has(entry.name)) stack.push(child)
        } else if (entry.isFile()) {
          const lower = entry.name.toLowerCase()
          if (CHECKABLE_EXTENSIONS.has(extname(lower)) && !lower.includes('.min.')) files.push(child)
        }
      }
    }
  }
  return [...new Set(files)]
}

async function main() {
  const { options, positionals } = parseOptions(process.argv.slice(2), {
    flags: ['json', 'quiet'],
  })
  if (options.help) {
    process.stdout.write(HELP)
    return
  }
  if (positionals.length === 0) throw new UsageError('Name at least one file or directory. Try --help.')

  const files = await collectPaths(positionals)
  const result = await checkFiles(files, { maxFiles: 500 })
  const gating = result.findings.filter((finding) => finding.severity !== 'info')

  if (options.json) {
    process.stdout.write(`${JSON.stringify({
      ok: gating.length === 0,
      filesChecked: result.filesChecked,
      findings: result.findings,
      skipped: result.skipped,
    }, null, 2)}\n`)
  } else if (!options.quiet) {
    const lines = []
    lines.push(`design-craft check: ${result.filesChecked} file${result.filesChecked === 1 ? '' : 's'} checked, ${result.findings.length} finding${result.findings.length === 1 ? '' : 's'}`)
    for (const finding of result.findings) {
      lines.push(`${finding.file}:${finding.line}:${finding.column} ${finding.severity} [${finding.rule}] ${finding.message}`)
      if (finding.fix) lines.push(`  fix: ${finding.fix}`)
    }
    if (result.skipped.length) lines.push(`(${result.skipped.length} file${result.skipped.length === 1 ? '' : 's'} skipped)`)
    process.stdout.write(`${lines.join('\n')}\n`)
  }
  process.exitCode = gating.length > 0 ? 2 : 0
}

main().catch((error) => fail(error, 'design-craft check'))
