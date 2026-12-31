# Small tools (kind: "app")

A calculator, converter, explorer, checklist or other page the reader operates. The
check does not ask for drawings. It cannot press buttons either, so correctness of the
handlers is yours to reason through.

- **Open in a working state.** The first screen shows a real result from sensible
  default input, not an empty form. The check's images are of that state.
- Every control has a visible `<label>`. Use native controls (`button`, `input`,
  `select`): they bring keyboard and focus behaviour. Group them in `.pv-controls`.
- Show the result in text (an `<output>` or a labelled element), not only as colour or
  position; put it next to the controls that change it. Use `aria-live="polite"` on a
  result that changes.
- One pure function computes the model; handlers read inputs, call it, and render. No
  hidden state in the DOM.
- Handle bad input in place: say what is wrong next to the field. Never `alert()`.
- State that should survive a reload (inputs, ticked items): `pv.store.set("key", value)`
  and `pv.store.get("key", fallback)`. `localStorage` is not available to served pages.
- Data to explore comes from `files`: `pv.csv("rows.csv")` returns objects keyed by
  the header row (values are strings; convert the columns you compute on).
- No network: everything the tool needs is in the page.
- `.split` puts a 320px side panel beside the main area above 1200px.

Start from `templates/tool.html`.
