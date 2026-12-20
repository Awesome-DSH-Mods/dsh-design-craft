# Copy and states

Words are interface material. They set the voice, explain the interaction, and
carry trust. Write them deliberately, not after the layout is done.

## Voice and language

- Use the reader's language and plain words. Match the formality the project
  already uses and keep it consistent (for example du/Sie or tu/vous).
- Prefer verbs and concrete nouns. Cut filler, hype, and adjectives that claim
  quality instead of showing it.
- Keep headlines specific to the subject. If a headline could sit on any
  product in the category, it is not doing work.
- Do not invent proof: no made-up statistics, logos, reviews, certifications, or
  "trusted by thousands". Use only supplied facts.

## Labels and actions

- Buttons and links name their result or destination: "Book a table", "Save
  changes", "View invoice", "Download report". Avoid "Submit", "Go", "Learn
  more" (unless the destination is truly general), or "Continue" when the next
  step is known.
- Keep action labels short (2-4 words) and start with a verb. Use sentence case
  consistently for buttons, labels, and headings.
- The label on the button must match what the screen says about the action.
  If the offer is a trial, the button says "Start free trial" or explains the
  condition right beside it.
- Links are for navigation; buttons are for actions. Do not style a link as a
  button when it only scrolls to a section on the same page.
- Controls and their results stay near each other. Do not put the price far
  from its conditions or the confirmation far from the thing it changed.

## Errors, empty, loading, and success

- Errors: say what happened, why if known, and the next action. Include the
  field or item name. Never blame the user or show a raw error code alone.
- Loading: show only truthful indicators. Skeletons that match the final
  layout, progress text when it is real, and nothing that claims completion
  before it happened.
- Empty states: explain what belongs here and offer the first action. Do not
  just say "No data".
- Success: confirm what changed and, when useful, offer the next step or a
  link to the result. Do not over-celebrate routine actions.
- Disabled actions: say or show why when the reason is not obvious.
- Destructive actions: name the object and the consequence; provide undo when
  possible. Never use a generic "Are you sure?"

## State checklist

For every data view or control in scope, check:

- default, hover, active/pressed, focus-visible, disabled, selected;
- loading, empty, error, success, partial data, very long content;
- keyboard use: Tab reaches controls in logical order, Enter/Space activate,
  Escape dismisses overlays, focus is not hidden or trapped;
- pointer and touch: targets are large enough and hover-only content also opens
  on focus or tap;
- 200% zoom and narrow width (360-390px) without clipping or overlap;
- reduced motion: transitions removed or shortened, nothing depends on them;
- dark and light themes, if both exist.

When a state cannot be built or verified (for example an email confirmation you
cannot trigger), say so in the handoff instead of implying it works.

## Interface microcopy habits

- Use one word for one concept everywhere: if the product says "workspace", do
  not call it "project" elsewhere.
- Numbers, units, dates, and currency follow the reader's locale; check that
  totals match their source.
- Confirmations and destructive dialogs repeat the object being acted on.
- Do not rely on placeholder text as a label. Persistent labels stay visible
  when the field is filled.
- Keep helper text short and adjacent to the field it explains.
- Avoid exclamation marks and all-caps shouting. Emphasis comes from position
  and wording.
