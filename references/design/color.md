# Color

Color should look like it came from the subject, not from a mood board of
default palettes. Decide the color strategy before picking values.

## Start from the scene

Write one sentence describing the real use: who uses this, where, for how long,
and in what light. That sentence decides light or dark far better than the
product category. A trading desk at night, a bakery menu in daylight, and a
bedside meditation app have different answers even if all three are "apps".

For a brand or redesign, start from confirmed assets and the direction: a
photograph, material, logo, or supplied palette. Do not replace a supplied
brand color with your own taste. If there is no starting point, choose a
specific world from `direction.md`, then derive colors.

## Choose a strategy

- **Restrained:** tinted neutrals plus one accent. Most screens people operate
  or read for long periods belong here. Accent marks actions, selection, and
  status, not decoration.
- **Committed:** one saturated hue carries 30-60% of the surface, with one or
  two neutrals. Strong for campaigns, product pages, and identity.
- **Full palette:** three to four named roles, each with a job. Requires
  discipline: map them to semantic tokens and keep them consistent.
- **Drenched:** the surface itself is the color, edge to edge, section by
  section. Use when the direction is a color field; everything else must stay
  quiet.

## Build tokens

- Define semantic roles: `--surface`, `--surface-raised`, `--text`, `--text-muted`,
  `--border`, `--action`, `--action-hover`, `--focus`, `--success`, `--warning`,
  `--error`, and on-colors for filled controls.
- Keep raw palette values separate from semantic roles when the project already
  has a token layer. Do not scatter hex literals across components.
- Use OKLCH or HSL to build scales with consistent lightness steps. Keep
  neutrals slightly tinted toward the direction's hue; pure gray next to a warm
  surface looks dead.
- On colored surfaces, tint secondary text from that hue (or derive it from the
  foreground). Gray text on a saturated background is the default mistake.
- Pick hover, active, disabled, and focus variants for every action color.
  Disabled states must still be recognizable and readable.

## Contrast and legibility

- WCAG AA is the floor: 4.5:1 for body text, 3:1 for large text and meaningful
  graphic boundaries. Aim higher for body copy on tinted backgrounds.
- Placeholder text is still text; do not make it the faintest gray on the page.
- Thin light type on photography fails quickly. Add a real scrim or move the
  text; do not rely on hope or a 5% overlay.
- Never use color alone for status, required fields, errors, selection, or
  chart series. Pair with text, pattern, icon, or position.
- Check dark and light themes separately if both exist; do not simply invert.
  Surfaces in dark theme should be layered tonal steps, not pure black with
  white text everywhere.
- In charts, choose categorical palettes that stay distinguishable for common
  color-vision deficiencies, label series directly when possible, and keep
  sequential scales monotonic in lightness.

## Restraint and emphasis

- One accent used consistently is stronger than four competing accents. If
  everything is emphasized, nothing is.
- Reserve the strongest contrast and saturation for the primary action and the
  leading content. Secondary controls should recede without becoming illegible.
- Gradients are legitimate when the subject earns them (light, depth, a
  material). A purple-to-blue gradient used as a generic "tech" finish is not.
- Shadows should have a small vertical offset and blur. Zero-offset colored
  glows are decoration and usually read as cliché.
- Glass or translucency only works when there is something meaningful behind it
  and legibility is verified at every scroll position. Do not default to it.

## Working with the tools

- `inspect` reports CSS custom properties, top computed text and background
  colors, and gradient counts per width.
- `audit` measures rendered text contrast against composited ancestor
  backgrounds. Text over images or gradients is skipped, so check those by eye
  in the screenshots.
- `check` flags `background-clip: text` (gradient text) in source.
