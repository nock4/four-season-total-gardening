# Garden dossiers (us-mi-se)

`dossiers.json` is project-authored research (December 2026): for each garden pick, the
gardener-facing facts (light, bloom, height, spread and lifespan, moisture, soil and pH,
salt, deer, wildlife, toxicity, edibility, cautions, 3D look) written in our own words,
each with a confidence (high = 2+ agreeing authoritative sources, medium, low) and 1-3
citations (URL + accessed date). Facts only; no text is copied from the cited pages.
Licence: CC0-1.0, like the pack's other compiled facts. The cited sources keep their own
terms; we cite them, we do not redistribute them.

The data loop reads it as the evidence source `fstg-garden-dossier-2026-12`
(`tools/data/src/dossier.ts`):

- high confidence: may set the field as sourced (eligible for review and apply);
- medium: sets the field as an estimate, with its citations in `fieldCitations`;
- low or "unknown": left unknown. Unknown safety stays "Not checked yet".
- Safety: a documented hazard is recorded as toxic even at medium confidence (caution
  wins); edible is true only at high confidence, with the part, the preparation and a
  "do not forage without expert ID" note.

`errata.json` lists corrections applied on read (the research file stays as delivered).
New dossiers come from a research step; see `docs/data/DOSSIER-PROMPT.md`.
