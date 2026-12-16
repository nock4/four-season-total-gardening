# Contributing

Thanks for helping. This project is young, so small, focused pull requests work best.

## Ground rules

- Run `pnpm check` before you open a pull request. CI runs the same steps.
- Keep the engine deterministic: no `Math.random()`, no clocks. Use the seeded RNG.
- All lengths are metres internally (`docs/units.md`). Convert feet only at the edges.
- Never commit real addresses, parcel numbers, photos of real houses or personal yard
  layouts. Test yards must be invented.
- Plant data needs a source. Every trait in a region pack has a `source` reference or
  is marked `estimate`. Nativity always needs evidence.
- Do not copy text, keys, maps or photos from Michigan Flora or other sites; cite the
  record id and write your own summary.

## Adding a species

Edit `regions/<region>/species.json`, then run `pnpm test`. The pack validator checks
the schema, unique ids, nativity evidence and unknown fields.

## Commit messages

Short imperative subject (`engine: add sight-zone check`), body if it needs explaining.

## Code of conduct

See `CODE_OF_CONDUCT.md`.
