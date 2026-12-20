# Critique and review

Critique is evidence-based judgment, not a list of personal preferences. The
goal is an honest, prioritized account of how well the surface serves the person
using it and how close it is to its stated direction.

## Protocol

1. **Read the truth.** Check `PRODUCT.md`, `DESIGN.md`, the request, and the
   scope. Know what the surface is supposed to do before judging whether it does.
2. **Look at the real render.** Run `inspect` at 1440 and 390 (add 768 when the
   layout changes there). Open the screenshots. Do not review CSS in isolation.
   Run `audit` for rendered contrast, overflow, labels, names, and alt text, and
   `check` on the relevant source files.
3. **Experience it as a first-time visitor.** Without scrolling, what is this,
   who is it for, what can I do, and is the next step obvious? If the page
   depends on the viewer knowing the product, say so.
4. **Probe the states that exist.** Use `--actions` for menus, tabs, form
   errors, dialogs, and theme toggles. If a state cannot be reached, name it as
   unverified.
5. **Assess against the brief and direction.** Judge execution, not whether
   you personally would have chosen another style. A style the brief demands
   is not a defect because you dislike it.
6. **Prioritize and stop.** Rank findings by impact. Link each to evidence
   (screenshot, selector, measured value, rule). Do not pad the list.

## Dimensions (score 0-4 each)

| Dimension | What good looks like |
| --- | --- |
| Clarity of purpose | The subject, audience, and main action are understood in seconds |
| Hierarchy and composition | One lead element, clear reading order, deliberate density |
| Typography | Suitable faces, legible sizes, sound measure, no broken wrapping |
| Color and contrast | Coherent palette, verified contrast, color carries meaning |
| Layout and spacing | Consistent rhythm, alignment, intentional whitespace, no clutter |
| Interaction and states | Controls behave as labeled; empty, loading, error, disabled states exist |
| Motion | Purposeful, restrained, interruptible, respects reduced motion |
| Copy | Specific, plain-language, action labels match outcomes, no invented claims |
| Accessibility | Keyboard access, visible focus, names and labels, zoom, target size |
| Distinctiveness | The direction belongs to this subject and is executed with commitment |

0 = absent or broken, 1 = major gaps, 2 = functional but generic or uneven,
3 = solid craft with minor issues, 4 = exceptional in this dimension.

Score honestly. A 4 is rare. Do not average away a zero in accessibility with
strong visual scores; report the dimensions separately and state the overall
impression in words. The score exists to focus the conversation, not to be a
precise measurement.

## Finding severity

- **P0, blocking:** the page or task cannot be completed, content is wrong or
  missing, data is misrepresented, or it is unusable with keyboard or zoom.
- **P1, major:** a core message, CTA, or state is unclear or broken; strong
  contrast failures; significant mobile layout failure; obvious slop pattern
  when the brief calls for distinction.
- **P2, minor:** noticeable polish issues that do not block understanding:
  inconsistent spacing, awkward wrapping, minor copy friction, weak hover
  states.
- **P3, suggestion:** a genuinely optional idea that could improve the result.

## Report format

Keep it short enough to act on:

```
# Critique: [surface]
Scope: [files/routes/states reviewed] · Widths: [checked] · Tools: [inspect/audit/check]

## Verdict
[2-3 sentences: what works, the main risk, and whether the direction is
clear enough to build on]

## What works
[2-4 specific strengths with evidence]

## Priority issues
1. [P1] [Issue] — evidence: [selector / screenshot / ratio]. Fix: [specific action].
2. ...

## Dimensions
Clarity 3 · Hierarchy 2 · Typography 3 · Color 4 · Layout 2 · States 1 ·
Motion 2 · Copy 3 · Accessibility 2 · Distinctiveness 3

## Verify or answer
[Open questions, states not reachable, decisions needed from the user]
```

Rules for findings:

- Cite where it was seen: route, selector, report field, or screenshot file.
- Say what the person loses because of it. "Heading wraps awkwardly at 390px"
  is weaker than "the 6-word H1 wraps to 4 lines and pushes the CTA below the
  fold on a 390px phone (screenshots/390.png)".
- Propose a fix that respects the direction. Do not push a different style as
  a correction.
- Do not report a problem you did not observe. "Possible contrast issue" is not
  a finding; measure it or mark it unverified.
- Separate defects from opportunities. A design that is hard to break is
  better than one that is merely pretty.

## Heuristic lenses

Use only the lenses that apply; do not turn this into a checklist for its own
sake.

- **First viewport:** what would a visitor describe an hour later? If the answer
  is a color or a mood, the concept has not landed.
- **Squint test:** blur your eyes on the screenshot. Is the hierarchy still
  clear? Does one thing lead?
- **Category test:** could this look have been generated from the category name
  alone? If yes, distinctiveness is compromised unless the brief demanded it.
- **Phone test:** at 390px, is anything covered, clipped, or unreachable? Are
  targets large enough? Is the main action still obvious?
- **Keyboard test:** Tab through. Is focus always visible? Can you reach and
  activate every control? Does Escape close overlays?
- **Zoom test:** 200% zoom. Does content reflow, or does everything clip?
- **Content test:** read the copy aloud as a first-timer. Do the buttons name
  what they actually do? Are numbers and claims true?
- **State test:** trigger loading, empty, error, and long-content. Are they
  designed or neglected?
- **Cognitive load:** is the page asking for decisions it has not given the
  person enough context to make? Too many equal-weight choices? Important
  limits shown only after commitment?

## Comparing two versions

When reviewing a revision, capture both versions at the same widths and states
with `inspect`, and run `compare` on the directories. Check that the intended
change happened and that unrelated areas did not move. A pixel-diff percentage
is not a quality score.

## Re-review

After fixes, verify each finding against a fresh capture. Do not accept "it
should work now". Mark findings resolved, still present, or changed. Stop
re-reviewing when no new defects are found, or after two rounds, and report
what remains.
