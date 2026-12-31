# Decks (kind: "deck")

Slides: one point each, read at a glance. Every top-level
`<section class="pv-slide">` is one screen. The shell prints no page header, snaps
scrolling to slides, moves with the arrow keys, Page Up/Down and Space, shows a slide
counter, and prints one slide per page.

- The first slide carries the title in an `<h1>` (the only kind besides `mock` where the
  body has one) and a one-line subtitle.
- One idea per slide: an `<h2>` that states the point as a sentence, then at most one
  figure, or three short bullets, or one big number. If a slide needs a paragraph, it
  is two slides or a document.
- Text is large by default; do not shrink it to fit more. Aim for under 40 words a slide.
- Figures: `<figure class="pv-figure">` with `pv.chart`, `pv.graph` or an image
  (`src="pv-file:name.png"`); keep them under about 60vh so the heading stays in view.
- Two things side by side: `.pv-columns` inside the slide.
- End with what you want from the audience: a decision, a next step.
- The check images show the slides stacked top to bottom.

Start from `templates/deck.html`.
