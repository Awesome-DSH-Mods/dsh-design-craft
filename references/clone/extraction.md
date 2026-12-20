# Extracting a design system

Extract mode turns a reference site into a design record you can build from,
without copying its identity. Keep the structural intelligence; replace the
brand.

## What to record

Use the `DESIGN.md` format (see `references/design/design-files.md`). Start from
observed evidence, not adjectives:

1. **Palette roles.** From the source's computed colors and CSS variables,
   identify roles: ground, surface, primary text, muted text, primary action,
   accent, success/warning/error. Note the contrast relationships and which
   colors carry meaning. Do not reuse the exact brand palette for a new brand
   unless the user asks; map the roles to new values.
2. **Type system.** Record display and text families, the actual size scale,
   weights, line heights, and tracking from the report. Note what makes the
   pairing work (contrast, width, tone). For original work, choose faces that
   achieve the same relationship, not the same files.
3. **Spacing and layout.** Container widths, grid columns, gutters, spacing
   steps that repeat, section rhythm, density changes. These are structural
   facts worth reusing.
4. **Shape and depth.** Radii, border usage, shadow vocabulary, surface
   layering.
5. **Motion.** Durations, easing, what moves, what triggers it, and whether it
   serves comprehension. Reuse the principles (restraint, one signature move,
   speed) rather than copying keyframes.
6. **Voice and content strategy.** Structure of headings, how much copy each
   section carries, how actions are labeled. Write the new brand's copy from
   scratch.
7. **Interaction patterns.** Navigation model, how states are revealed, how
   feedback is given. Keep patterns; replace identity.

## Writing the record

```markdown
---
name: <new direction name>
description: <one line about the new surface>
colors:
  ground: "..."
  ink: "..."
  action: "..."
typography:
  display: { fontFamily: "...", fontSize: "...", fontWeight: 600, lineHeight: 1.05 }
  body: { fontFamily: "...", fontSize: "1rem", fontWeight: 400, lineHeight: 1.55 }
rounded: { sm: "...", md: "..." }
spacing: { sm: "...", md: "...", lg: "..." }
---

## Overview
[The new idea in one paragraph. State what was learned from the reference and what is new.]

## Colors
[Roles and meaning in the new palette.]
...
```

Prose explains why and where; tokens give the exact values. Only include
sections the new design actually has.

## Keeping structure, changing identity

Keep:

- information architecture and reading order that clearly worked;
- spacing logic, grid behavior, density rhythm;
- type scale relationships and contrast structure;
- motion principles and interaction feedback patterns;
- accessibility choices worth matching (focus treatment, target sizes).

Replace:

- name, wordmark, logo, tagline, and all copy;
- exact brand colors; derive a new palette for the new brand;
- custom illustrations, photography, icon sets, and fonts;
- distinctive signature visual devices that make the source recognizable.

If a "new" design would be recognized as the source with different words, it is
not an original design.

## Build and verify

1. Write `DESIGN.md` for the new world and the five-line contract for the surface.
2. Build the new page using the new palette, type, copy, and assets.
3. Capture it with `inspect --full --scroll` at 1440 and 390.
4. Run `audit` and `check`; fix the real issues.
5. Use `compare` against your own previous capture to check drift after edits.
6. In the handoff, name what came from the study and what is original. Include
   the licenses of any new fonts or images.

## Licenses and attribution

Measurements, layout logic, and interaction patterns are study material. Fonts,
photos, illustrations, icons, and code are licensed works. Record their source
and license, use only what the new project may use, and keep attribution where
a license requires it.
