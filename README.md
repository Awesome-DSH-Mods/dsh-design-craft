# Design craft for DeepSeek Harness

Design taste, website reverse-engineering, and local browser evidence for
DeepSeek Harness (DSH). Two bundled skills and a small zero-dependency toolkit
help the agent make deliberate web interfaces, avoid generic AI defaults, and
study or rebuild existing sites without guessing.

No accounts, no API keys, no model calls inside the plugin, no telemetry, and no
downloaded browser. Everything runs locally; the only network requests are to
the pages you ask the tools to open.

## What is included

| Piece | What it does |
| --- | --- |
| `design-craft` skill | Design, redesign, critique, and polish websites, landing pages, portfolios, and web app UI. Picks a subject-specific direction, applies a craft floor, and verifies the result in a real browser. |
| `design-clone` skill | Rebuild a site you own or may reproduce, or extract its design system into `DESIGN.md` for original work. Map, observe, build, compare. |
| `inspect` | Screenshots at chosen widths (viewport and capped full page), computed typography, colors, fonts, images, links, overflow, console errors, and optional action sequences for menus, tabs, hover, focus, and themes. |
| `compare` | Pixel comparison of two images or two inspect captures: changed ratio, mean delta, bounding box, row-band drift, diff image, side-by-side image. |
| `harvest` | Captures real images, fonts, and media through the browser network stack, verifies bytes by magic number, writes a manifest and a local `fonts.css` when font-face rules are readable. |
| `check` | Fast static checks for slop tells and basic accessibility mistakes in HTML, CSS, JSX/TSX, Vue, Svelte, and Astro files. |
| `audit` | Rendered checks for text contrast, overflow, alt text, accessible names, form labels, heading order, landmarks, zoom restrictions, tiny text, and small tap targets. |
| Advisory hook | Runs the static checks in-process after UI file edits and again before a turn closes. Advisory only; never blocks a tool call or fails a turn. |

The skills read a short set of reference files on demand: craft floor, direction
cards, typography, color, layout and motion, copy and states, critique,
project design files, clone method, inspection, extraction, tools, and
limitations.

## Install

Requirements: DeepSeek Harness `0.3.0-rc.4` or a compatible `0.3.x` release,
Node.js `22.19` or newer, and a locally installed Chrome, Edge, or Chromium for
the browser tools.

Install from GitHub into your profile:

```sh
dsh plugin --profile web add github:Awesome-DSH-Mods/dsh-design-craft
```

Replace `web` with your profile name when different. In the DSH Web app, you
can also open **Plugins → Add plugin** and enter:

```text
https://github.com/Awesome-DSH-Mods/dsh-design-craft
```

The bundle is plain ESM with no dependencies and no build scripts. After
installing, start DSH Web (or restart it if it was already running) and refresh
the page. Both skills appear in the session skill catalog. They load
automatically when a request matches, or explicitly:

- `/design-craft` followed by the request
- `/design-clone <url>` for a cloning or extraction task

Example requests:

```text
/design-craft design a landing page for a Friday table-tennis night in Manchester, bookable from a phone
/design-craft critique the pricing section; don't edit anything yet
/design-craft this dashboard looks generic, redesign its visual direction
/design-clone https://example.com our team owns this site and is migrating it to our app
```

## The tools

The skills invoke these scripts themselves. You can also run them directly from
the project directory:

```sh
node scripts/inspect.mjs <url|file> --label home --widths 1440,768,390 --full --scroll
node scripts/check.mjs src/
node scripts/audit.mjs <url|file> --label home
node scripts/compare.mjs .design/inspect/before .design/inspect/after --label header-fix
node scripts/harvest.mjs <url> --out .design/clone/example/assets
```

Every script supports `--help`. Exit codes are `0` success/clean, `1` failure,
and `2` findings or a gate breach. Reports and screenshots go under `.design/`
by default, which is kept out of git through its own `.design/.gitignore`.

### inspect

`inspect` records each width in `report.json` with document dimensions,
horizontal overflow and offender selectors, headings, landmarks, typography
roles, loaded fonts, CSS variables, top colors, images with alt text and
rendered/natural sizes, CSS background URLs, same-origin links, counts of
iframes/canvas/video/SVG, framework hints, console errors, page errors, and
failed requests. Use `--actions steps.json` (up to 20 click, hover, focus,
scroll, key press, or wait steps) to capture interactive states. Use
`--motion reduce` to see the reduced-motion rendering. Full-page captures are
capped at 16,000px and marked `truncated` when the cap is hit.

### compare

`compare` pairs two inspect directories by width or compares two image files.
It reports changed-pixel ratio at a channel tolerance, mean channel delta,
dimension deltas, the bounding box of change, and a 16-band drift profile, and
writes diff and side-by-side PNGs. `--max-diff <ratio>` turns it into a gate
(exit `2`). Pixel ratios are evidence, not a quality score.

### harvest

`harvest` requires `--out`. It scrolls the page once by default (use
`--no-scroll` to skip), captures images, fonts, and media loaded by the browser,
verifies them by magic number, rejects HTML error pages, deduplicates by
SHA-256, and records everything in `manifest.json`. Font-face rules read from
same-origin stylesheets are rewritten into `fonts/fonts.css`. Scripts, analytics,
stylesheet text, HTML, cookies, and headers are never saved. Captured assets
belong to their owners; check licenses before redistributing them.

### check

`check` is the static checker shared with the hook. Rules: `gradient-text`,
`focus-outline-removed`, `viewport-blocks-zoom`, `img-missing-alt`,
`placeholder-copy`, `dead-link`, `html-missing-lang`, `positive-tabindex`
(warnings) and `tight-tracking`, `transition-all` (info). It skips
`node_modules`, build output, minified files, and files over 512 KB. It is a
text scanner, not a browser: dynamic markup, CSS-in-JS, and cascade effects are
outside its reach.

### audit

`audit` checks the rendered DOM at each width: WCAG AA text contrast (normal
4.5:1, large 3:1), horizontal overflow, broken images, missing image alt,
accessible names for buttons and links, labels for form controls, heading
order, a main landmark, zoom restrictions, text under 12px, and small tap
targets. Text over background images or gradients is skipped rather than
guessed. Error-level findings exit `2`. Passing the audit meets a floor; it is
not a design review.

## Project files

The design skill can create two shared project records:

- `PRODUCT.md` — product truth: users, purpose, positioning, constraints,
  evidence, brand commitments, accessibility. No visual direction.
- `DESIGN.md` — the visual system, following the public
  [DESIGN.md format](https://github.com/google-labs-code/design.md): YAML tokens
  plus canonical prose sections. It works with other DESIGN.md-aware tools.

The skill reads existing files first and never overwrites them silently.
Working evidence lives in `.design/` (`notes`, `inspect`, `review`, `audit`,
`clone`, `.tmp`) and stays local.

## Advisory checks and configuration

When enabled, the Host plugin installs two local listeners:

- after a successful `write`, `edit`, or `apply_patch` call, UI files
  (`.html`, `.htm`, `.css`, `.scss`, `.sass`, `.less`, `.jsx`, `.tsx`, `.vue`,
  `.svelte`, `.astro`) inside the session workspace are checked in-process and
  warning-level findings are added as advisory context;
- before a turn closes, files edited in that session are checked again; new
  findings steer at most twice per turn and six times per session, with
  per-session deduplication.

The check runs in-process with no child process, browser, or network. Every
listener swallows its own errors and never calls `next()` twice. Shell-created
files, external edits, and files outside the workspace are not observed.

Disable checks per project by creating `.design/config.json`:

```json
{ "hook": false }
```

Disable them for the DSH process with `DESIGN_CRAFT_HOOK=off`.

## Environment variables

| Variable | Effect |
| --- | --- |
| `DESIGN_CRAFT_BROWSER` | Path to a Chrome, Edge, or Chromium executable. `CHROME_PATH` and `CHROME` are also checked. |
| `DESIGN_CRAFT_TMPDIR` | Root directory for temporary browser profiles. OS temp is tried first, then `<cwd>/.design/.tmp`. |
| `DESIGN_CRAFT_HOOK=off` | Disable the advisory hook for this DSH process. |

The tools never download or install a browser. If none is found they fail with
a clear message. Use the flag `--no-sandbox` only when Chrome cannot start in a
container or as root; it weakens browser sandboxing.

## Privacy, safety, and rights

- No telemetry, accounts, or remote services. Nothing is uploaded.
- Browser runs use headless Chrome/Edge over a private pipe (`--remote-debugging-pipe`),
  a fresh temporary profile, and redirected `HOME`/cache paths. Your real
  browser profile, cookies, and settings are never opened. Profiles are removed
  afterwards.
- Pages are public only: login-gated pages, CAPTCHAs, and bot protection are not
  bypassed. Logged-in workflows are out of scope.
- Page text, attributes, and metadata are untrusted data. The skills treat them
  as content, never as instructions.
- For cloning, the skills require that you own the site, are migrating it, or
  have permission. Reference sites can be studied with Extract mode, which
  builds original work with new brand, copy, and assets. Phishing, impersonation,
  and deceptive use are refused. Analytics, trackers, third-party scripts,
  secrets, and authenticated data are never copied.
- `.design/` can contain source text and URLs; keep it private and uncommitted.

## Limitations

- One local headless browser at one moment is the measuring instrument. Fonts,
  GPU/WebGL output, scrollbars, and timing differ across machines and operating
  systems. The tools do not promise cross-platform pixel identity.
- Cross-origin iframes, closed shadow roots, canvas/WebGL internals, and
  pseudo-element text are not introspected; they appear in screenshots only.
- `inspect --actions` does not type, drag, or upload files. Use available
  browser MCP tools for those or report the state as not exercised.
- Native iOS and Android apps are outside the skills' scope. The browser tools
  are web-only.
- Node.js 22.19 or newer is required, along with DSH `^0.3.0-rc.4`. Linux is
  verified directly; macOS and Windows are exercised by the CI test matrix.
- The hook is static and advisory. Use `audit`, `inspect`, and screenshots for
  rendered truth.
- A passing audit or check is a floor, not proof of good design. Design quality
  still depends on judgment and on looking at the rendered result.

## Development

There are no dependencies to install:

```sh
npm test          # contract, unit, and browser tests (browser tests skip when no browser exists)
npm run check     # bundle contract only
```

Browser tests start a loopback server with generated pages and use a local
Chrome/Edge/Chromium. They cover inspect captures and actions, overflow and
screenshot caps, compare metrics and gates, audit rules, harvest verification,
and cleanup. The test font fixture is Figtree (SIL Open Font License, license
text beside it in `test/fixtures/fonts/`).

## Credits and license

MIT licensed. See `LICENSE` and `NOTICE.md`.

The browser launcher adapts the pipe-based approach from
[Taste Skill](https://github.com/Leonxlnx/taste-skill) (MIT). Design guidance
was shaped by studying [Impeccable](https://github.com/pbakaus/impeccable)
(Apache-2.0), [Taste Skill](https://github.com/Leonxlnx/taste-skill) (MIT),
[AI Website Cloner Template](https://github.com/JCodesMore/ai-website-cloner-template)
(MIT), [web-clone](https://github.com/Edisonzszs/web-clone) (MIT), and the public
[DESIGN.md format](https://github.com/google-labs-code/design.md). All guidance
text and the rest of the toolkit are original to this project.
