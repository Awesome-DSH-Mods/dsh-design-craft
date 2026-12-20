---
name: design-clone
description: >-
  Use when cloning, rebuilding, migrating, or reverse-engineering an existing
  website, or when studying a site's design to make something original.
  Captures the source at several widths and states, harvests real assets,
  compares rendered results, and can extract a DESIGN.md system.
---

# Design clone

Rebuild a website the user owns or may reproduce, or extract a site's design
system for original work. The workflow is Map, Observe, Build, Compare. Evidence
beats guesses; real assets beat substitutes.

The skill base directory is printed in `<skill_resources>`. Run bundled tools as
`node "<base>/scripts/<tool>.mjs" ...` and read references from
`<base>/references/...`.

## 1. Rights and outcome

- **Rebuild** (the user owns the site, is migrating it, or has permission):
  reproduce its look and behavior in the user's codebase, then provide a
  replacement checklist for brand assets and copy if the result will be
  published under a different owner.
- **Extract** (any reference site the user does not own): study structure,
  tokens, and interaction patterns, write a `DESIGN.md`-style record, and build
  an original design with the user's own brand, copy, and assets. Never ship the
  source's logos, illustrations, photos, or copy as the user's own.

Refuse phishing, impersonation, or any use intended to deceive. Do not bypass
logins, paywalls, CAPTCHAs, or anti-bot protections. Ask one question when the
outcome is unclear. If a site's terms forbid reproduction, say so and offer the
Extract path or a study from user-supplied material.

## 2. Map

Inspect the source home page and read the target project (framework, routes,
styles, components, build command). Record a short route map in
`.design/notes/<site>-map.md`: each source URL, the local route and files that
own it, and which pages are in scope. Preserve existing routes in the target
project. Keep one origin per app unless the user asks otherwise.

## 3. Observe before building

Read `references/clone/inspection.md`. Capture the source in `.design/clone/<site>/`:

```sh
node "<base>/scripts/inspect.mjs" <source-url> --out .design/inspect/<site>-source \
  --label <site>-source --widths 1440,768,390 --full --scroll
node "<base>/scripts/harvest.mjs" <source-url> --out .design/clone/<site>/assets
node "<base>/scripts/audit.mjs" <source-url> --label <site>-source
```

For menus, tabs, accordions, hover states, themes, and dialogs, write a small
actions JSON file and rerun `inspect` with `--actions <file>`. Each step is
`click`, `hover`, `focus`, `scroll`, `press`, or `wait` (at most 20). For motion,
note whether the trigger is click, hover, scroll, time, or pointer, and capture
before, during, and settled states where it matters.

Record what you observe: section order, max width, gutters, type roles, colors,
focal assets and crops, scroll/snap behavior, motion timing, and interactions.
Mark each note as **observed** (measured or seen in source) or **inferred**.
Never present an inference as measured.

## 4. Build

### Rebuild

- Use the user's stack. Follow its conventions; do not force a new framework.
- Recreate structure semantically: shared layout, navigation, footer, buttons,
  inputs, cards, sections. Do not copy minified production bundles, tracking
  scripts, pixels, source maps that were not published, or secrets.
- Use real text, images, SVGs, fonts, and video for in-scope content. Track every
  source URL to its local path through the harvest manifest. Verify content
  type, not just extension: a URL ending in `.png` can return AVIF or HTML.
- Self-host fonts through a real `@font-face` setup when licenses allow. If a
  license does not allow it, use a licensed alternative and disclose the
  substitution.
- Recreate each observed interaction. Rewrite in-scope links to local routes;
  leave out-of-scope destinations pointing to the source and list them.
- Never copy analytics, ad pixels, session recorders, chat widgets, or
  third-party scripts. Third-party embeds (maps, video, payment) stay as embeds
  or become labeled placeholders.
- For an isolated runtime API that the page calls, capture only what is needed
  for a labeled mock, never authenticated data or personal information.

### Extract

Read `references/clone/extraction.md`. Write `DESIGN.md` with real tokens and
rules derived from the observations (colors, type scale, spacing, radii,
shadows, motion), then design the user's own surface with its own content,
assets, and a direction that is not a copy of the source's identity. Reuse
structural ideas and measurements, not logo, copy, or photography. Verify the
new page with `inspect`, `audit`, `check`, and `compare` against your own
before/after captures.

## 5. Compare and repair

Capture the local result at the same widths and states:

```sh
node "<base>/scripts/inspect.mjs" <local-url> --out .design/inspect/<site>-local \
  --label <site>-local --widths 1440,768,390 --full --scroll
node "<base>/scripts/compare.mjs" .design/inspect/<site>-source .design/inspect/<site>-local \
  --out .design/review/<site> --label <site>
node "<base>/scripts/audit.mjs" <local-url> --label <site>-local
node "<base>/scripts/check.mjs" <local source files>
```

Open the side-by-side images and the source and local screenshots. Fix in this
order: missing sections or broken layout, geometry and sizing, type and
wrapping, asset choice and crop, spacing, then motion. Rerun after fixes. Do at
most three repair rounds; report the remaining differences precisely.

For Rebuild, check the actual workflow: navigation, mobile menu, tabs, hover or
focus states, primary actions, media controls, console errors, missing assets,
and horizontal overflow. For Extract, check that no source identity leaked into
the new design and that the new design meets the same floor.

## 6. Deliver

Return: how to run it, the route map, where the comparison lives, what was
checked, and remaining gaps. For Rebuild, include a replacement checklist for
brand names, logos, unique copy, trademarks, and licensed assets before public
deployment. Never call a rebuild pixel-perfect unless a matched comparison
supports it; even then say which widths and states were compared.

## Limits

Content behind login, payments, personalized feeds, CAPTCHAs, and bot protection
is out of scope. Canvas/WebGL internals, closed shadow roots, cross-origin
iframes, and DRM video are not extracted; they appear only in screenshots.
Streaming media and runtime-only data may be missing. The tools capture public
pages only. Name these limits in the report instead of hiding them.

## References

| File | Load when |
| --- | --- |
| `references/clone/method.md` | Scope, rights, modes, and the detailed workflow |
| `references/clone/inspection.md` | Before capturing a source site |
| `references/clone/extraction.md` | Extract mode: turning observation into DESIGN.md and original work |
| `references/shared/tools.md` | Flags, outputs, exit codes for the tools |
| `references/shared/limitations.md` | Before claiming what was verified |
| `references/design/craft-floor.md` | Before editing UI in Extract mode or building the local result |
