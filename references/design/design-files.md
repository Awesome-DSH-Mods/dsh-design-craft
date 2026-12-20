# Project design records

Two files at the project root keep design work consistent across sessions:

- `PRODUCT.md`: durable product truth and constraints. No visual direction.
- `DESIGN.md`: the visual system, following the public
  [DESIGN.md format](https://github.com/google-labs-code/design.md): YAML tokens
  for exact values and Markdown sections for how to use them.

Both files are shared project artifacts and should be committed. Screenshots,
reports, and working notes go in `.design/`, which stays local.

## PRODUCT.md

Write it when the project has no record and the design work needs product truth.
Ask only for what the repository and request cannot answer. Use a short,
factual structure; omit empty sections.

```markdown
# Product

## Platform
web

## Users
[Primary audience, the situation they are in, and what they are trying to do.]

## Purpose
[What the product makes possible and why it exists.]

## Positioning
[What makes it meaningfully different or specific. No slogans.]

## Operating Context
[Where, when, on what device, and alongside what other tools it is used.]

## Capabilities and Constraints
[Confirmed functions, stack constraints, terminology, open decisions.]

## Brand Commitments
[Existing name, voice, assets, colors, typography, and identity constraints. Omit if none.]

## Evidence on Hand
[Real copy, data, demos, testimonials, assets and their paths. State what does not exist yet.]

## Accessibility
[Known user needs, required standard, language requirements. Omit if not established.]
```

Rules: record confirmed facts and clearly marked open questions. Never place a
visual direction, palette, or page concept here. When revising, keep existing
confirmed facts and change only what the user confirms.

## DESIGN.md

`DESIGN.md` captures a chosen visual world or an incumbent design system that
should survive future work. Write it when:

- the user chooses a new direction and the design system needs to be recorded;
- an existing codebase has a coherent visual system and no written record;
- the user asks to document, refresh, or change the design system.

Do not rewrite it for a local section, a small feature, or an unapproved system
change. Never overwrite an existing file silently; show the current file and
ask whether to refresh, overwrite, or merge.

The file has two layers:

1. YAML design tokens (front matter or a `yaml` fenced block inside a section).
2. Prose sections in the canonical order. Tokens are normative; prose explains
   where and how to apply them.

Canonical section order (omit irrelevant ones):

1. Overview (also "Brand & Style")
2. Colors
3. Typography
4. Layout
5. Elevation & Depth
6. Shapes
7. Motion & Micro-interaction
8. Voice & Content Strategy
9. Components
10. Do's and Don'ts

### Minimal example

```markdown
---
name: Field Notes
description: Field notebook utility for a research team.
colors:
  ink: "#141414"
  paper: "#f4f0e6"
  moss: "#2f5d3a"
  clay: "#b5522c"
typography:
  display:
    fontFamily: "Newsreader, Georgia, serif"
    fontSize: "3.25rem"
    fontWeight: 500
    lineHeight: 1.05
  body:
    fontFamily: "Public Sans, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.55
rounded:
  sm: 3px
  md: 8px
spacing:
  xs: 4px
  sm: 8px
  md: 16px
  lg: 32px
motion:
  state-change:
    duration: 140ms
    timingFunction: ease-out
components:
  button-primary:
    backgroundColor: "{colors.moss}"
    textColor: "{colors.paper}"
    rounded: "{rounded.sm}"
    padding: "12px 20px"
---

## Overview

**Idea:** a working field log. Paper, ink, and two landscape colors; nothing
decorative competes with the entries.

## Colors

Ink on warm paper for long reading, moss for primary actions, clay only for
errors and overdue items.

## Typography

Newsreader for the notebook's titles and pull quotes; Public Sans for controls
and body copy. Body stays 16px or larger.

## Layout

Single 680px reading column beside a narrow index rail on wide screens; one
column with a top index on phones. 8px spacing base.

## Elevation & Depth

Flat. Dividers are 1px ink at 12% opacity. Raised sheets appear only for open
menus and dialogs.

## Shapes

3px on inputs and buttons, 8px on sheets. No pills except status tags.

## Motion & Micro-interaction

State feedback only, 140ms ease-out. No entrance animation for content.

## Voice & Content Strategy

Sentence case. Actions say what happens ("Save entry"); errors name the entry
and the next step.

## Components

- Buttons: primary moss with paper text; secondary paper with ink border.
- Inputs: paper surface, ink text, visible 2px focus ring in moss.

## Do's and Don'ts

- Do keep colors for meaning; don't add a second accent without revising this file.
- Do use real entry text; don't fill space with sample metrics.
```

Notes on tokens:

- Valid top-level token groups include `colors`, `typography`, `rounded`,
  `spacing`, `motion`, and `components`; keep only groups the project uses.
- Use token references like `{colors.moss}` inside `components`, not among
  primitives.
- Every token in the file must exist in the code, and vice versa for durable
  tokens. Do not invent future tokens.
- CSS color formats may be hex, rgb(), hsl(), or oklch(); keep the format the
  project already uses.
- The optional official linter is `npx @google/design.md lint DESIGN.md`. Do
  not install it automatically; if the user has network and wants validation,
  ask before running it. Our skills must not depend on it.

## `.design/` working folder

```
.design/
  .gitignore          # contains "*" so the folder never pollutes git
  notes/              # direction contracts, route maps, decisions
  inspect/<label>/    # report.json, summary.md, screenshots/
  review/<label>/     # compare outputs
  audit/<label>/      # audit.json, audit.md
  clone/<site>/       # harvested assets and manifests
  .tmp/               # browser temp fallback when OS temp is unavailable
```

Create `.design/.gitignore` with a single `*` line the first time you write
there. Never add runtime artifacts to the project's own `.gitignore`; never
commit `.design/`. Do not put durable decisions or tokens only in `.design/`;
they belong in `DESIGN.md` or the code.

## When capturing an existing system

1. Search real sources: CSS custom properties, Tailwind theme config, token
   files, component library themes, global styles, and rendered computed values
   from `inspect` if a page runs.
2. Extract only values that are actually reused. Stop at the real scale.
3. Confirm qualitative language with the user: the idea in one line, the
   palette's character, and the one or two constraints that matter. Keep it
   short.
4. Write the file, then compare every token with the source. Remove anything
   that does not exist in the code.
