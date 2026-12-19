# Four Seasons Total Gardening

A free, open-source browser app for designing native gardens for your own yard, by hand
or by talking to an AI. You draw your yard, pick a style, and get a planting plan you can
edit, check, count, price and walk through in 3D. Southeast Michigan comes first; other
regions can be added as data packs.

## Status

Phase 1 (a solo designer, no accounts) is complete: site drawing, a five-question wizard,
five styles, plan editing, plant cards with light/water/soil fit, objects, checks, totals,
a printable plan and install sheet, a 3D view you can orbit and walk, copy-paste AI,
name-a-plant and exports. Everything is saved on your device, and once loaded the app works
offline (it installs as a home-screen app; a service worker caches the app and the
Michigan plant data). No accounts, no analytics, no tracking. `#/demo` opens the demo
yard directly. Accounts, sharing and
co-editing come in phase 2.

## How to use

1. **Start.** Choose _Plan my garden with 5 questions_ (yard size, sun, soil, look, upkeep,
   budget, then a style) or _Start a new garden_ for a blank lot. _Explore the demo yard_
   shows an invented example.
2. **Draw your site** (Site mode): the lot, house, doors and windows, paving, existing
   trees, overhead wires, and where it's sunny, wet or clay. Tap corners, or type sizes.
   To trace instead, _Start from your address_ (or Site → _Aerial photo_) puts a free USDA
   NAIP aerial photo under the plan at true scale; you can fade, lock, move, turn and
   calibrate it, or use your own photo or survey. Your address is only sent to look it up
   (OpenStreetMap Nominatim) and isn't saved; the photo and its location stay on your
   device and out of exports unless you tick _include aerial photo and location_.
3. **Plant** (Plant mode): draw beds, then pick a plant from the _Plants_ tab and draw a
   drift, a matrix (an even fill), a scatter or single plants. The list puts the plants
   that suit the selected bed first. Type any name, even misspelt, to find a plant; if it
   isn't in the Michigan list yet you can _Suggest it_ (kept on your device, exportable).
4. **Add things** like benches, bird baths, paths, fences and patios from _Things_.
5. **Check** the _Checks_ tab (spacing, sight lines, wires, light/water/soil fit) and
   _Totals_ (plant counts, cost range, bloom through the year).
6. **See it in 3D**: switch _Plan → 3D_. Orbit, or _Walk_ with arrow keys/WASD or the
   on-screen stick. Tap a plant for its card; tap anything and use _Move this plant_ to
   nudge it. Change the season and plant age with the sliders.
7. **Ask an AI** (optional): the _Ask AI_ tab walks you through 1 copy your request,
   2 paste it into ChatGPT, Claude or Gemini, 3 paste the reply back; it checks and
   previews the answer before anything changes. See
   [docs/ai.md](docs/ai.md).
8. **Print and export**: ⋯ menu → _Plan sheet, plant list and install sheet_ (print or
   save as PDF), _Save a copy to a file_, or _Export pictures and TreeGen Studio scene_
   (plan PNG, 3D PNG, and a Scene Designer file for
   [TreeGen Studio](https://samg-coder.github.io/ProcThreeTree/?view=scene)).

## Run it

You need Node 22+ and pnpm 10+.

```sh
pnpm install
pnpm check          # typecheck, lint, test, build
pnpm --filter @fstg/web dev   # the app at http://localhost:5173
pnpm e2e            # build + Playwright end-to-end tests (phone and desktop)
```

Screenshots of the demo page at phone and desktop sizes (fails on any console error):

```sh
pnpm --filter @fstg/web build
node apps/web/scripts/shots.mjs shots/   # set CHROMIUM_PATH to reuse an installed Chromium
```

The demo yard (`apps/web/src/demo-yard.json`) is invented and is itself built through the
command layer: `pnpm --filter @fstg/web demo:make`.

## How it works

Every change to a garden is a typed command (`addBed`, `drawDrift`, `placePlant`,
`swapSpecies`, ...) with a JSON Schema. The canvas, the wizard, an AI assistant or an
outside agent all call the same commands, and every result goes through the same rules
engine (spacing, sight lines, power-line heights, light/soil/water fit). See `AGENTS.md`
and `docs/`.

All lengths inside the app are metres. See `docs/units.md`.

## License and credits

Code: MIT (see `LICENSE`). Plant facts we wrote ourselves are offered under CC0; source
links are kept for everything else (USDA PLANTS is public domain; Michigan Flora records
are cited by id, never copied).

3D plant models come from [TreeGen / ProcThreeTree](https://github.com/SamG-Coder/ProcThreeTree)
by SamG-Coder and contributors, MIT licensed. The optional grass, flower and climbing-vine
models in the 3D trial come from [WeedsJS](https://github.com/maxliebscher/WeedsJS) by Max
Liebscher, MIT licensed (off by default; the default 3D view draws grass matrices and
climbing vines with our own small procedural models). See `THIRD_PARTY.md`.

Plant photos on the info cards are by iNaturalist and Wikimedia Commons contributors, used
only under CC0, CC BY or public-domain terms (never NC, ND or SA). Each card credits its
photographer, licence and source page; the full list is in the app's About sheet and in
`regions/us-mi-se/photos/credits.json`.

Aerial photos: USDA NAIP imagery via USGS The National Map, with USGS The National Map
Imagery Only as a fallback (both public domain). Address search: OpenStreetMap Nominatim,
data © OpenStreetMap contributors, ODbL. See `THIRD_PARTY.md`.

## Set up your AI once

In Ask AI, expand **Set up your AI once**. Copy the instructions into a Claude Project,
ChatGPT Project (free), custom GPT (paid plan) or Gemini Gem. Upload `plants.json` there.
Tick **My AI is already set up** and paste each short request into that same assistant.
It gets the revision, your words and a plan summary, not the manual or plant list.
Leave private details out of your words. Review the preview before applying changes.

## For AI agents: where the docs live

Start at https://four-seasons-total-gardening.pages.dev/llms.txt. The production build serves
`/llms-full.txt` (guide, command examples and units), `/agents/commands.md` (allowed edits),
`/AGENTS.md` (repo notes), and `/schemas/command.schema.json`, `/schemas/project.schema.json`
and `/schemas/species.schema.json`. Use `/data/us-mi-se/plants.json` and
`/data/us-mi-se/objects.json` for public ids. Not checked does not mean safe.
The full command schema includes edits that AI replies cannot use.
