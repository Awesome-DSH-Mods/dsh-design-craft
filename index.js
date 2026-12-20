/**
 * dsh-design-craft: design taste and website reverse-engineering for
 * DeepSeek Harness.
 *
 * The Host plugin registers two bundled skills with the package root as their
 * resource base. When enabled, it also installs the advisory design-check
 * hook, which runs the static checker in-process after UI file edits and at
 * turn end. No browser, network access, or child process is started here.
 */
import { fileURLToPath } from 'node:url'
import { loadSkills } from './lib/skills.js'
import { readHookConfig } from './lib/config.js'
import { installHook } from './lib/hook.js'

export const name = 'design-craft'
export const inject = ['skills']

const packageRoot = fileURLToPath(new URL('.', import.meta.url))

function messageOf(error) {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Mount the plugin.
 * @param {any} ctx Cordis plugin context.
 * @param {any} config Row configuration from cordis.patch.yml.
 */
export function apply(ctx, config = {}) {
  let skills = []
  try {
    skills = loadSkills(packageRoot)
  } catch (error) {
    ctx.logger?.warn?.(`design-craft: skills could not be loaded: ${messageOf(error)}`)
  }

  for (const skill of skills) {
    try {
      ctx.effect(
        () => ctx.skills.register({
          name: skill.name,
          description: skill.description,
          whenToUse: skill.whenToUse,
          source: 'bundled',
          provider: name,
          path: skill.path,
          resourceBase: { kind: 'directory', path: packageRoot },
          invocation: { modelInvocable: true, userInvocable: true },
          content: skill.content,
        }),
        `design-craft: ${skill.name} skill`,
      )
    } catch (error) {
      ctx.logger?.warn?.(`design-craft: ${skill.name} could not be registered: ${messageOf(error)}`)
    }
  }

  const hookConfig = readHookConfig(config)
  if (!hookConfig.enabled) return
  try {
    ctx.effect(
      () => installHook(ctx, hookConfig),
      'design-craft: advisory design checks',
    )
  } catch (error) {
    ctx.logger?.warn?.(`design-craft: advisory checks could not be installed: ${messageOf(error)}`)
  }
}
