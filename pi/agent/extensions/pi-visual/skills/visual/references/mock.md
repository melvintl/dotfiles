# Design mocks (kind: "mock")

A picture of a screen or component as it should look. The shell adds nothing visible:
no header, no padding, no background, no forced dark theme. The body is the canvas and
may contain its own `<h1>`.

- Set the mock's own background, text colour and fonts on a root element; do not rely
  on page defaults. The One Dark tokens and `pv-*` classes are available if the design
  is meant to match the other pages, but a mock of a light product should simply use
  that product's colours.
- Build at the real size: a 1280px-wide desktop frame, or a fixed-width component on a
  neutral backdrop. State the intended viewport in the `summary`.
- Use real copy and realistic data, not lorem ipsum. Show one meaningful state; put
  other states (empty, error, hover) side by side as labelled frames rather than
  behind interaction.
- Images: `files` and `src="pv-file:name.png"`. System fonts, or a font file attached
  through `files` and declared with `@font-face { src: url(pv-file:name.woff2) }`.
- The check still reports contrast, clipping, overflow and script errors; fix those,
  they are design defects too.
- Compare the first-screen image with what you intended before handing over.

Start from `templates/mock.html`.
