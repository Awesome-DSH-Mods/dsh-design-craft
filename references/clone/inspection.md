# Inspecting a source page

Collect the evidence that changes what you build. One page brief with real
measurements is worth more than a DOM dump.

## Baseline capture

```sh
node "<base>/scripts/inspect.mjs" <source-url> \
  --out .design/inspect/<site>-source --label <site>-source \
  --widths 1440,768,390 --full --scroll
node "<base>/scripts/audit.mjs" <source-url> --label <site>-source
node "<base>/scripts/harvest.mjs" <source-url> --out .design/clone/<site>/assets
```

`--full --scroll` scrolls through the page first so lazy images, reveals, and
sticky scenes initialize, then returns to the top and captures the viewport and
a capped full-page screenshot. `--motion reduce` captures the reduced-motion
version; use it when the source respects the preference.

Record for each width:

- section order and landmarks (header, nav, main sections, footer);
- container width, gutters, column structure, spacing rhythm;
- computed type roles from the report; verify wrapping on the screenshots;
- colors (CSS variables, top computed text/backgrounds);
- hero and section imagery, crops, background images, videos/canvases;
- overflow (or its absence) and console/page errors.

## Observing states and interactions

Static screenshots miss most behavior. Write an actions file and rerun
`inspect` with `--actions`. Steps run in order, each state gets a screenshot,
and a failed step stops the sequence with the error recorded.

```json
{
  "steps": [
    { "do": "click", "selector": "button[aria-label='Open menu']" },
    { "do": "wait", "ms": 400 },
    { "do": "hover", "selector": "nav a:nth-child(2)" },
    { "do": "press", "key": "Tab" },
    { "do": "scroll", "target": "#pricing" },
    { "do": "focus", "selector": "input[name='email']" }
  ]
}
```

Allowed steps: `click` and `hover` (real pointer events), `focus`, `scroll`
(CSS selector or `top` / `bottom`), `press` (Enter, Escape, Tab, Space, arrow
keys, Home, End, PageUp, PageDown), and `wait` (0-10000ms). `inspect` records
the active element, URL, scroll position, and scroll dimensions after each
step. There is no typing or drag step; for those, use available browser tools
or ask the user.

What to probe:

- navigation: closed/open mobile menu, dropdowns, sticky states after scroll;
- content: tabs, accordions, carousels at their boundaries, filters, search
  overlays, theme toggles;
- forms: empty, focused, invalid, disabled, success if reachable without
  submitting real data;
- overlays: dialogs, lightboxes, Escape and close behavior;
- hover-only reveals on desktop (and check whether they also work on tap).

## Trigger classification

Before reproducing motion, decide what drives it:

| Trigger | How to recognize | What to capture |
| --- | --- | --- |
| Time | Starts on load, loops, pauses | Initial, mid, loop point; check any pause control |
| Scroll reveal | Plays once when entering viewport, may reverse | Before entering, during, settled |
| Scroll progress | Position maps to progress; pinned scenes | Start, middle, end; scroll distance and release |
| Click / hover / focus | State changes on input | Before and after |
| Pointer / canvas | Follows pointer or runs in canvas/WebGL | Movement range, renderer type, fallback |

A click-triggered imitation of a scroll-driven scene is a different product.
A static screenshot replacement for a looping animation is not the same design.
Record the real driver and which parts you reproduced.

## Assets and fonts

`harvest` uses the browser's network stack and writes `manifest.json`. Use it
for:

- images (`currentSrc`, `srcset` variants, CSS backgrounds, lazy-loaded images);
- fonts (`@font-face` URLs, often on third-party CDNs);
- media (video/audio files and posters within size limits).

Check the manifest for:

- content verified by magic bytes, not extension (a `.png` URL can return AVIF);
- failed or missing assets and the reason;
- local paths (`images/<host>/...`, `fonts/<host>/...`) to use in the rebuild;
- `fonts/fonts.css` when readable font-face rules were captured.

SVG files can contain scripts. Treat captured SVGs as untrusted when inlining
them; prefer `<img>` or sanitize before embedding. Blob URLs and streaming media
(HLS/DASH) are not captured as files.

## Source structure

- Inspect the HTML output and public source maps when available; do not try to
  bypass protections to get them.
- Generated sites (Framer, Webflow, page builders) reveal structure through
  data attributes and rendered layout, not through meaningful class names.
  Never copy generated classes as your component architecture.
- Measure important values in the live DOM with browser evaluation when you
  need specifics beyond `inspect`'s report: `getBoundingClientRect()`,
  `getComputedStyle()`, `document.fonts`, CSS custom properties.
- Treat every inferred rule as a hypothesis until confirmed at a second width
  or state. Mark observations as **observed** or **inferred** in your notes.

## Responsive sweep

A desktop screenshot scaled down is not a mobile reference. Capture at least
1440, 768, and 390; add widths around visible layout changes (navigation
collapse, column count, image crop) when the source is complex. Note where the
navigation, type scale, grid, imagery, and section order change.
