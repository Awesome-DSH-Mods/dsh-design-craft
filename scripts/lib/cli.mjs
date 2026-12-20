/**
 * Small option parser shared by the command-line tools.
 */

export class UsageError extends Error {
  constructor(message) {
    super(message)
    this.name = 'UsageError'
    this.code = 'USAGE'
  }
}

function camel(key) {
  return key.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase())
}

/**
 * Parse long options and positionals.
 * @param {string[]} argv
 * @param {{ flags?: string[], values?: string[], multi?: string[] }} spec
 * @returns {{ options: Record<string, any>, positionals: string[] }}
 */
export function parseOptions(argv, spec = {}) {
  const flags = new Set(spec.flags ?? [])
  const values = new Set(spec.values ?? [])
  const multi = new Set(spec.multi ?? [])
  const options = {}
  const positionals = []
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--help' || arg === '-h') {
      options.help = true
      continue
    }
    if (arg === '--') {
      positionals.push(...argv.slice(index + 1))
      break
    }
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=')
      const key = eq === -1 ? arg.slice(2) : arg.slice(2, eq)
      const inline = eq === -1 ? undefined : arg.slice(eq + 1)
      if (flags.has(key)) {
        if (inline !== undefined) throw new UsageError(`Option --${key} does not take a value.`)
        options[camel(key)] = true
        continue
      }
      if (values.has(key)) {
        let value = inline
        if (value === undefined) {
          value = argv[index + 1]
          if (value === undefined || value === '') throw new UsageError(`Option --${key} needs a value.`)
          index += 1
        }
        if (multi.has(key)) {
          const name = camel(key)
          if (!Array.isArray(options[name])) options[name] = []
          options[name].push(value)
        } else {
          options[camel(key)] = value
        }
        continue
      }
      throw new UsageError(`Unknown option: --${key}. Try --help.`)
    }
    if (arg.startsWith('-') && arg !== '-') throw new UsageError(`Unknown option: ${arg}. Try --help.`)
    positionals.push(arg)
  }
  return { options, positionals }
}

/** Parse a bounded integer option. */
export function intOption(value, name, { fallback, min, max, integer = true } = {}) {
  if (value === undefined || value === null || value === '') return fallback
  const number = Number(value)
  if (!Number.isFinite(number) || (integer && !Number.isInteger(number))) {
    throw new UsageError(`${name} must be ${integer ? 'an integer' : 'a number'}, got "${value}".`)
  }
  if (min !== undefined && number < min) throw new UsageError(`${name} must be at least ${min}.`)
  if (max !== undefined && number > max) throw new UsageError(`${name} must be at most ${max}.`)
  return number
}

/** Parse a comma-separated list of positive integers. */
export function widthList(value, fallback = [1440, 390], max = 6) {
  if (value === undefined) return fallback
  const parts = String(value).split(',').map((part) => part.trim()).filter(Boolean)
  if (parts.length === 0 || parts.length > max) {
    throw new UsageError(`--widths needs between 1 and ${max} comma-separated widths.`)
  }
  const widths = parts.map((part) => {
    const width = Number(part)
    if (!Number.isInteger(width) || width < 240 || width > 3840) {
      throw new UsageError(`Width "${part}" must be an integer between 240 and 3840.`)
    }
    return width
  })
  return [...new Set(widths)]
}

/** Print a CLI failure consistently and set the exit code. */
export function fail(error, prefix) {
  process.exitCode = 1
  const message = error instanceof Error ? error.message : String(error)
  process.stderr.write(`${prefix}: ${message}\n`)
}
