# Typography

Type carries most of the visual identity in interface work. Choose it for the
subject, set it for reading, and test it with real strings.

## Choosing faces

- Start from what the project already licenses or loads. Do not add a new
  family to a coherent existing system without a reason.
- For a new direction, pick a display face with a visible point of view and a
  text face that stays out of the way. One family across many weights is also a
  valid, disciplined choice.
- Read the specimen at real size before committing: check weights available,
  italics, numerals, punctuation, accents, and the scripts the content needs.
- A neutral face is fine for dense product UI; it is not an identity. If the
  face could be swapped for any other without changing the page, the direction
  is not relying on type yet.
- Avoid defaulting to the reflex faces listed in `craft-floor.md` unless the
  brand or brief already uses them.
- Only use fonts the project may self-host or load legitimately. Never copy a
  paid font file into the project; use a licensed alternative and disclose it.

## Scale and rhythm

- Build a small scale with clear steps, for example a 1.125-1.333 ratio for
  product UI, or a larger jump between display and body for editorial pages.
- Set `html` base to 100% and size body copy in `rem`. Let users scale text.
- Display headings can use `clamp()` with a lower and upper bound. Verify both
  ends on real content.
- Keep a consistent relationship between weight and size: usually one heavy
  display weight, one medium emphasis weight, and one regular reading weight.
- Long-form measure: 45-75 characters per line. Interface sidebars and cards
  are often 35-55.
- Line height: tight (1.0-1.15) for large display type, 1.35-1.5 for interface
  text, 1.5-1.7 for long-form paragraphs.
- Space above a heading should exceed space below it. Headings belong to what
  follows.

## Detail rules

- Default tracking is correct. Slight tightening (up to about -0.02em) can help
  large display text in some faces; never go below -0.04em.
- Use tracking increases only for genuinely small labels or a deliberate
  all-caps treatment. A tiny uppercase tracked label above every heading is a
  cliche, not a system.
- Use tabular numerals (`font-variant-numeric: tabular-nums`) in tables, timers,
  prices, and changing values; proportional numerals read better in prose.
- Balance only short headings (1-3 lines): `text-wrap: balance`. Use
  `text-wrap: pretty` for short paragraphs if supported. Neither replaces a
  sensible measure.
- Avoid fake bold, fake italics, and too many weights. Two or three weights of
  one family read more coherent than five scattered weights.
- Avoid centered paragraphs longer than about three lines.
- Do not set critical interface text in images. Real text stays selectable,
  searchable, translatable, and zoomable.
- Use actual punctuation: curly quotes only if the content uses them
  consistently, no ALL CAPS for long passages, no spaced-out letters as a
  substitute for hierarchy.

## Responsive and international text

- Test the longest real strings, not "Lorem ipsum". Header items, buttons, and
  table cells wrap or truncate intentionally; nothing overlaps.
- Prefer wrapping to truncation; truncate only when the full value is available
  nearby or on focus.
- Do not set fixed heights on text containers. Use min-height and let content
  grow.
- For CJK content, avoid extremely tight tracking and pick a face with proper
  glyph coverage; for RTL, use logical properties (`margin-inline-start`,
  `text-align: start`) and a face that supports the script.
- Check numerals, dates, and currencies with the reader's locale formatting.

## Font loading

- Self-host open-license fonts from the project when possible. Use WOFF2;
  subset only when the tooling is already present.
- `font-display: swap` or `optional`; never block all text on a font download.
- Preload at most the one or two faces used in the first viewport. Every extra
  preload delays something else.
- Keep fallback stacks with similar metrics where available and test the swap.
  Layout shift caused by late fonts is a bug.
- Do not silently replace a brand or supplied font with a system font and call
  the design finished. If a font is missing, say so.

## Working with the tools

- `inspect --widths 1440,390 --full` reports the computed families, sizes,
  weights, line heights, and letter spacing for representative selectors, plus
  the font faces the page actually requested and their status.
- The screenshots are the source of truth for wrapping and overflow; computed
  numbers explain what you see.
- In clone work, `harvest` captures the real font files and builds a
  `fonts.css` for font-face rules it can read. Check licenses before shipping.
