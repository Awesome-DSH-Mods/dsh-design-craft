# Layout and motion

## Layout

### Structure

- Choose a composition before decorating it: a single focused column, an
  editorial split, a bento of unequal cells, a full-bleed stage, a dense tool
  layout with a persistent rail. The structure should express the direction.
- Use CSS Grid for page-level structure and Flexbox for components. Avoid
  absolute positioning except for overlays and deliberate art direction.
- Establish a content width. Full-bleed sections can sit inside a narrower
  reading container. Do not let paragraphs run the full width of a 1440px
  screen.
- Set a spacing scale (4/8 base) and use it. Repetition creates rhythm; arbitrary
  per-section margins destroy it.
- Let density vary across the page. A dense demonstration needs breathing room
  around it. Do not build every section from the same padding and heading
  pattern.
- Prefer whitespace and alignment to dividers and boxes. Cards are a choice,
  not a default container.

### Responsiveness

- Design for the narrow width as its own layout, not a squeezed desktop.
  Reorder or simplify content in the DOM deliberately.
- Add breakpoints where the content breaks, not at device names. Use a fluid
  grid with `minmax()` and container queries for components where supported.
- Never use fixed heights on text blocks. Media can use `aspect-ratio` and
  explicit crops.
- Avoid horizontal overflow: check long unbroken strings, wide tables, code
  blocks, absolutely positioned decorations, and negative margins. Tables can
  scroll inside their own labelled container.
- Touch targets: at least 24x24 CSS px, 44px for primary mobile controls.
  Leave enough spacing between adjacent targets.
- Sticky headers stay small and must not hide focused anchors. Use
  `scroll-margin-top` when they exist.
- Test at 360-390px, 768px, and 1440px, plus 200% zoom. Verify there is no
  content loss at any of them.

### Depth and surfaces

- Choose one elevation story: flat with tonal layers, hairline borders, or soft
  shadows with consistent offset. Mixing all three without intent looks
  assembled from parts.
- Repeated containers should have consistent radii. Pills are for compact
  controls, not every card.
- Backgrounds can carry atmosphere, but keep them behind the content. Avoid
  busy textures or animated backgrounds under body copy; verify contrast
  against the real rendered background.

## Motion

### What moves

Motion should explain change or provide feedback:

- state feedback on controls: hover, press, focus, selection;
- directional transitions: a dialog grows from its trigger, a panel slides from
  the edge it belongs to;
- loading indicators tied to real waits;
- one signature sequence for the page's main idea (a product demo animating its
  mechanism, a chart drawing its data, a hero image settling in).

Everything else generally should not move. Repeating the same fade-up on every
section is a tic, not a motion language.

### Timing and easing

- State feedback: 100-200ms. Entrances and larger transitions: 200-450ms.
  Exits are faster than entrances.
- Use an ease-out curve for elements entering, ease-in for leaving, and
  ease-in-out for movement between two states.
- Animate `transform` and `opacity`; `clip-path`, `filter`, and `background`
  are valid when they stay compositor-friendly. Do not animate `width`,
  `height`, `top`, or `left` unless you have measured that it is cheap enough
  or no alternative exists.
- Keep movement small and readable. A 24-40px rise with fading is plenty for an
  entrance. Use springs for interactive objects only when overshoot matches the
  direction.

### Motion accessibility and fallbacks

- `@media (prefers-reduced-motion: reduce)` must remove parallax, scroll-driven
  movement, autoplaying looping animation, and large translation. Keep
  immediate state feedback.
- Content is visible by default without JavaScript. Progressive enhancement:
  scroll-triggered reveals should start from a state that still becomes
  visible, never leave sections at `opacity: 0` if the observer never fires.
- Respect `prefers-reduced-motion` in `inspect --motion reduce` captures: both
  normal and reduced views must remain usable.
- Scroll effects must not hijack scrolling, trap the user, or break the browser's
  native scrollbar. Do not simulate smooth scrolling with JavaScript unless the
  target interaction truly needs it.

## Working with the tools

- `inspect --widths 1440,768,390 --full --scroll` gives you layout evidence at
  each size after lazy content has loaded.
- Capture interaction states with `inspect --actions steps.json` (click, hover,
  focus, scroll, key press, wait; at most 20 steps). A click-driven menu and a
  hover-driven menu are different implementations; verify which one the source
  uses.
- `compare` shows where two renders diverge, including row-band summaries. It
  is useful for large layout drift and for checking an edit did not move other
  things; it is not a verdict on quality.
