/**
 * Hook configuration, clamping, and opt-out precedence.
 *
 * Precedence for disabling checks:
 *   1. DESIGN_CRAFT_HOOK=off in the DSH process environment
 *   2. <project>/.design/config.json with {"hook": false}
 *   3. the bundle row config in cordis.patch.yml (hook.enabled)
 */
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

export const DEFAULT_HOOK_CONFIG = Object.freeze({
  enabled: true,
  stopPass: true,
  timeoutMs: 5000,
  stopTimeoutMs: 5000,
  maxStopSteersPerTurn: 2,
  editMaxFindings: 10,
  editMaxChars: 2000,
  turnMaxFindings: 15,
  turnMaxChars: 4000,
})

function intInRange(value, fallback, min, max) {
  if (!Number.isFinite(value)) return fallback
  return Math.min(max, Math.max(min, Math.trunc(value)))
}

function bool(value, fallback) {
  return typeof value === 'boolean' ? value : fallback
}

/** Normalize the row's hook config into a complete, clamped object. */
export function readHookConfig(config) {
  const raw = config && typeof config === 'object' && config.hook && typeof config.hook === 'object'
    ? config.hook
    : {}
  const d = DEFAULT_HOOK_CONFIG
  return {
    enabled: bool(raw.enabled, d.enabled),
    stopPass: bool(raw.stopPass, d.stopPass),
    timeoutMs: intInRange(raw.timeoutMs, d.timeoutMs, 100, 60000),
    stopTimeoutMs: intInRange(raw.stopTimeoutMs, d.stopTimeoutMs, 100, 60000),
    maxStopSteersPerTurn: intInRange(raw.maxStopSteersPerTurn, d.maxStopSteersPerTurn, 0, 10),
    editMaxFindings: intInRange(raw.editMaxFindings, d.editMaxFindings, 1, 30),
    editMaxChars: intInRange(raw.editMaxChars, d.editMaxChars, 300, 8000),
    turnMaxFindings: intInRange(raw.turnMaxFindings, d.turnMaxFindings, 1, 40),
    turnMaxChars: intInRange(raw.turnMaxChars, d.turnMaxChars, 300, 12000),
  }
}

/** True when the process environment turns the hook off. */
export function hookDisabledByEnv(env = process.env) {
  const value = String(env?.DESIGN_CRAFT_HOOK ?? '').trim().toLowerCase()
  return value === 'off' || value === '0' || value === 'false' || value === 'no' || value === 'disabled'
}

/** True when the project's .design/config.json opts out of the hook. */
export async function projectHookDisabled(cwd) {
  if (!cwd) return false
  try {
    const raw = await readFile(join(cwd, '.design', 'config.json'), 'utf8')
    const parsed = JSON.parse(raw)
    if (parsed?.hook === false) return true
    if (parsed?.hook && typeof parsed.hook === 'object' && parsed.hook.enabled === false) return true
    return false
  } catch {
    return false
  }
}

/** Complete opt-out decision for hook passes. */
export async function hookDisabled({ cwd, env = process.env } = {}) {
  if (hookDisabledByEnv(env)) return true
  return projectHookDisabled(cwd)
}
