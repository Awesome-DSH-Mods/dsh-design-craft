# Craft floor

The minimum bar for shipped web UI. The floor keeps work professional and
avoids known AI-default patterns; it is not a style. Direction, subject, and
brief decide what makes the page memorable. When the floor and a clear brief
conflict, the brief wins.

## Content and truth

- Use real copy, real data, and real assets when they exist. Never invent
  claims, benchmarks, customers, testimonials, awards, prices, or legal terms.
- When real content does not exist, label sample data clearly in the surface
  and in the handoff. An invented number presented as fact is a defect.
- Keep names, quantities, dates, and units together. Check that totals and
  summaries match their source.
- Preserve existing copy outside scope. Clarify meaning with the user instead
  of rewriting their terms.
- State a credential, status, or result only when the interface can know it.
  "Saved" appears after a confirmed save, not when a request was sent.

## Hierarchy and composition

- Each view has one dominant idea and an obvious next action. The first viewport
  says what this is, why it matters, and what to do without requiring a scroll.
- Give one element the lead: a photograph, a headline, a demonstration, a
  chart, or a product surface. Everything else supports it.
- Use contrast in scale, weight, density, and color deliberately. If
  everything is bold, large, or bright, nothing is.
- Group related things and separate groups with space before adding borders,
  cards, or dividers. Prefer one container level; nested cards are almost
  always wrong.
- Vary density across a long page: a dense passage earns a quiet one. Do not
  repeat one section skeleton from top to bottom.
- Align to a real grid. A deliberate asymmetry is fine; accidental 3px offsets
  are not.

## Typography

- Two families (display + text) with one extra for code or data is usually
  enough. Three is the ceiling without a clear typographic concept.
- Body text at comfortable reading size, default 16px, with line height around
  1.45-1.65. Measure around 45-75 characters for long-form text.
- Avoid setting functional text below 12px. Labels, captions, and metadata
  still need to be readable on a phone.
- Respect real font metrics: test the actual strings, including accents,
  descenders, long words, numbers, and CJK or RTL text when relevant.
- Do not fake hierarchy with letter-spacing tricks. Display tracking below
  -0.04em generally breaks letterforms; tighter than -0.02em needs a reason.
- Use `text-wrap: balance` for short headings and `text-wrap: pretty` (where
  supported) for short blocks; never rely on them to fix a bad measure.
- Load fonts so text stays visible: `font-display: swap` or `optional`, subset
  where sensible, preload only the face used above the fold, and keep a metric-
  compatible fallback.

## Color and contrast

- Decide light or dark from the real use scene (who, where, how long, under
  what light), not from category habit.
- Body text contrast at least 4.5:1; large text (about 24px, or 18.66px bold)
  at least 3:1. Placeholder text should also be readable, not a whisper.
- On tinted or colored surfaces, tint secondary text from that surface's hue
  instead of lazy gray. Never put low-contrast gray on a saturated background.
- Color is never the only signal for state, selection, or error.
- Keep a small semantic token set: surfaces, text, border, action, states,
  focus, success, warning, error. Build it once, use it everywhere.
- One accent used consistently beats four accents competing. If the brief
  calls for a drenched color field, commit to it at full page scale.

## Space, layout, and responsiveness

- Use a spacing scale (for example 4/8 based). Repeated values create rhythm;
  random margins do not.
- Put more space above a heading than below it so the heading belongs to the
  content that follows.
- Touch targets at least 24x24px with clear separation; 44px is better for
  primary mobile actions.
- Test around 360-390px and 1440px, plus a mid width near a layout change.
  Content must reflow without horizontal scrolling, clipped controls, or
  overlapping text.
- Never set fixed heights on text containers. Allow wrapping and growth.
- Respect 200% zoom and larger user font sizes. Do not disable pinch zoom.
- Keep sticky and fixed elements small; they must not cover focused controls
  or hide content on short viewports.

## Motion

- Motion explains change (where something came from, what was added, what is
  loading) or adds one authored moment. It is not applied to every section.
- Animate transform, opacity, clip-path, and filters. Avoid animating layout
  properties unless measured necessary.
- State feedback belongs around 100-200ms. Larger entrances 200-450ms with a
  decelerating ease. Exits are quicker than entrances.
- Content must be visible by default when motion is unavailable, interrupted,
  or during server rendering. Do not hide content until a scroll listener
  reveals it.
- Honor `prefers-reduced-motion: reduce`: remove parallax, large movement, and
  autoplaying loops while keeping state changes understandable.

## Interaction and states

- Every interactive element has default, hover, focus-visible, active, and
  disabled states where applicable. Controls that do something show the result.
- Focus is always visible. Removing an outline requires an equally visible
  replacement that survives backgrounds and themes.
- Use the right element: buttons for actions, links for navigation, real inputs
  with labels. Add ARIA only when native semantics cannot express it.
- Cover loading, empty, error, success, offline, and long-content states for
  data views. Errors say what failed and what the person can do next.
- Destructive actions confirm or offer undo. Never rely on color alone.
- Keyboard: logical DOM order, Escape closes overlays, visible focus is not
  trapped, and modals return focus.

## Imagery, icons, and illustration

- Use imagery that depicts the actual subject, product, or material. A generic
  stock smiling team photo is a downgrade, not decoration.
- Verify every image loads, has meaningful alt text (or empty alt when purely
  decorative), and is cropped deliberately with `object-position` when needed.
- Icons come from one coherent set with consistent stroke and weight; do not
  mix emoji, filled and outline sets, and Unicode glyphs.
- Do not draw geometric stand-ins (blobs, circle masks, layered gradients) in
  place of an image that the brief requires. Either author a real illustration
  or leave the space honest.
- Background artwork must not fight text. Keep contrast measured, not assumed.

## Copy

- Use plain, concrete language in the reader's language. Cut set-up
  paragraphs, slogans without information, and adjectives that assert quality
  instead of showing it.
- Name actions by their result: "Save changes", "Send invoice", "Book a table".
  Not "Submit", "Go", or "Continue" when the action can be more specific.
- Errors: what happened, why if known, and the next step in the same message.
- Empty states explain what belongs here and offer the first action.
- Numbers, units, dates, and currencies follow the reader's locale and stay
  consistent across the surface.

## Defaults to refuse

These are category reflexes, not permanent bans. When the brief asks for one,
the user's brand already owns one, or the concept genuinely needs one, use it
with intent and say why.

- Gradient-filled text standing in for scale or weight.
- A small uppercase tracked "eyebrow" label above every section heading.
- Numbered section labels (01 / 02 / 03) where the order carries no meaning.
- Identical icon + heading + text card grids repeated as the page structure.
- Cards inside cards, or rounded rectangles nested as decoration.
- The hero-metric template: big number, tiny label, three supporting stats.
- Purple-to-blue "tech" gradients, neon glow on dark surfaces, or glass blur
  used as a default finish rather than a specific material idea.
- A one-sided colored stripe down a rounded card.
- Hard offset shadows outside an intentional neo-brutalist direction.
- Pill-shaped everything; radii above about 20px on every container.
- The same "modern" faces with no reason: Inter, Poppins, Montserrat, Roboto,
  Open Sans, Lato, Playfair Display, Cormorant, DM Sans, Space Grotesk, Syne,
  Plus Jakarta Sans, Outfit, Fraunces. A neutral UI face is legitimate for dense
  controls, but it is not an identity. State why the chosen face belongs.
- Emoji or Unicode glyphs standing in for icons.
- Lorem ipsum, "Your headline here", or dead `href="#"` controls left in a build.
- Repeating the same fade-up reveal on every section, or slow cinematic
  animation that delays the only thing the page is for.
- Dark mode or light mode chosen because the product is in a category.

## The finish bar

Work is finished when:

- the primary task works with keyboard and pointer;
- text is readable at every shipped width, including over imagery;
- no content is clipped, overlapping, or hidden behind a loading animation;
- all states in scope exist and have been looked at;
- the rendered result matches the direction you committed to, or you said what
  changed and why;
- the handoff lists what was verified and what was not.

The floor is not the goal. Once the floor is met, spend the remaining effort on
the one thing a visitor would remember and describe an hour later.
