# Clone method

Cloning is evidence work. The source page is the authority for appearance,
copy, assets, and behavior; your guesses are not.

## Rights first

- **Rebuild** applies when the user owns the site, is migrating it, or has
  permission. If publishing under a different owner, finish with a replacement
  list for brand names, logos, unique copy, and licensed assets.
- **Extract** applies to any other reference. Study structure, spacing, type
  systems, color roles, and interaction patterns; write an original design with
  the user's brand, copy, and assets. Do not ship the source's logos,
  illustrations, photographs, or text as the user's own.
- Refuse phishing, impersonation, fake login screens, or any deceptive use. Do
  not bypass logins, paywalls, CAPTCHAs, DRM, or anti-bot protection.
- Respect licenses for fonts, images, and code. Record the source and license
  of anything reused, and check terms where scraping or reproduction is
  restricted.

## Modes

| | Rebuild | Extract |
| --- | --- | --- |
| Goal | Match the source in the user's stack | Transfer design principles into new work |
| Uses source assets? | Yes, when permitted | Only as study material; new work uses its own |
| Copy | Reproduce in-scope copy; flag brand-specific claims | Write original copy for the new brand |
| Main checks | Source vs local screenshots and states; behavior | Own before/after captures; floor and identity separation |

## Step 1: Map

Capture the source home page with `inspect` (no scrolling required for the map)
and read the target project: framework, routes, styles, components, build
command, and conventions.

Write `.design/notes/<site>-map.md`:

```markdown
Source: https://example.com/
Outcome: rebuild | extract
Stack: [target framework and command]

| Source URL | Local route | Owner files | In scope |
| --- | --- | --- | --- |
| / | / | app/page.tsx, components/sites/example/* | yes |
| /pricing | /pricing | app/pricing/page.tsx | yes |
```

Rules: preserve existing authored routes; never overwrite unrelated pages.
Query strings and fragments usually describe states of one route; reproduce the
states that matter. One origin per app unless the user asks for a combined
site. Do not start crawling more pages than the user named or approved.

## Step 2: Observe

Follow `references/clone/inspection.md`. Save evidence under
`.design/clone/<site>/` and `.design/inspect/<site>-source/`. At minimum:

- `inspect` at 1440, 768, and 390 with `--full --scroll`;
- `--actions` for each meaningful interactive state you can find (menu, tabs,
  accordion, theme toggle, dialog);
- `harvest` for real images, fonts, and media;
- `audit` on the source to know its accessibility baseline (do not promise to
  fix the source's defects unless the user asks).

Do not start building until section order, layout measurements, type roles,
color roles, key assets, and interaction behavior are recorded with evidence.

## Step 3: Build (Rebuild)

- Follow the target project's stack and conventions. In an empty project, ask
  for the stack or use the simplest one that fits; do not install a framework
  just because the template you saw used it.
- Build shared layout, navigation, footer, buttons, inputs, and cards first;
  then sections. Keep components named for their role, not the source's
  generated class names.
- Use real text and media for in-scope content. For each asset, follow the
  harvest manifest from source URL to local path. If an asset failed, record
  the gap; use a visibly similar replacement only if the user agrees, and label
  it.
- Recreate fonts with a real `@font-face` setup if licensed; never silently
  substitute a system face.
- Reproduce interactions that exist in scope: menus, tabs, sliders, hover
  reveals, sticky scenes, form validation. Leave out-of-scope links pointing at
  the source and list them.
- Strip tracking, analytics, pixels, chat widgets, and third-party scripts.
  Leave embeds (maps, video, payments) as embeds or replace them with clearly
  labeled placeholders.
- Treat anything dynamic from the source (CMS data, APIs, personalization) as a
  labeled mock unless the user provides a real data source. Never copy
  authenticated data or secrets.

## Step 4: Build (Extract)

Follow `references/clone/extraction.md`. Produce a `DESIGN.md`-style record of
what you learned, then build an original surface. Check that no source logo,
unique copy, photography, or brand color combination is carried over by
accident; similarities should be in structure and craft, not identity.

## Step 5: Compare and repair

Capture the local result at the same widths and states as the source, then:

```sh
node "<base>/scripts/compare.mjs" <source-inspect-dir> <local-inspect-dir> --mode full
```

Look at the side-by-side images first. Fix in this order:

1. missing sections, broken layout, wrong page order;
2. geometry: widths, gutters, column counts, sticky/overlay behavior;
3. typography: family, size, weight, line-height, wrapping;
4. assets: wrong image, crop, aspect, missing font;
5. color and contrast;
6. spacing rhythm;
7. motion and interaction details.

Recapture affected views after each batch. Do not edit the source screenshots.
Visual diff percentages are evidence for locating drift, not proof of quality:
anti-aliasing, fonts, scroll position, and animations cause noise.

Check behavior by exercising the built page: navigation, mobile menu, tabs,
accordions, form states, keyboard focus, console errors, failed requests, and
overflow. Run `audit` and `check` on the local result.

## Step 6: Deliver

Report:

- how to run the result and which routes exist;
- the outcome mode and where evidence lives;
- what was compared (widths, states, tools) and what still differs;
- for Rebuild: the replacement checklist before public deployment;
- known limitations: unreachable states, missing assets, dynamic behavior
  mocked, canvas/WebGL differences.

Never say "pixel-perfect" without a matching capture, and even then qualify it
with the widths and states compared.

## Scoping guidance

- Start with one page or the user's named pages. A site-wide crawl needs
  explicit agreement.
- If a source is very large or heavily animated, deliver the highest-value page
  completely before starting another.
- When the source is behind login, broken, or blocks headless browsers, stop
  and report. Offer the Extract path or ask for exported HTML/screenshots the
  user has rights to provide.
