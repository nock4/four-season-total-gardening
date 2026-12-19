# Ask an AI (copy and paste)

You don't need AI to finish a garden in Four Seasons Total Gardening. This optional step
lets you use the chat AI you already have (ChatGPT, Claude or Gemini, free or paid) to
suggest changes. The app makes no network calls for it: you copy a request, paste it into
your chat, and paste the reply back. Nothing changes until you press **Apply**, and one
Undo takes it all back.

## AI browser agents

Open a garden. If your agent supports WebMCP it can discover the tools directly.
For agents that run page JavaScript, inspect `window.fstgAgent.tools` for the same names,
examples and input schemas. Try `await window.fstgAgent.callTool('get_plan_summary', {})`.
This shares local dimensions and item ids, not saved names, address, geographic coordinates or photos.
Only use agents you trust: a browser extension may also see what's on screen.

- Read `get_checks`, `get_totals` or `get_bloom_calendar` with `{}`. Counts run January to December.
- `list_plants` accepts optional light, moisture, soil, height (maximum metres), bloomMonth (1–12) and text filters. Not checked does not mean safe.
- Read `get_allowed_commands`, then call `propose_changes` with `{note, commands}` (1–60 edits, metres, x east and y south). Wait for the gardener to choose **Apply changes** or **Reject**. Never press either for them. Closing or replacing the preview rejects it.
- `undo_last_ai_change` asks for confirmation only when the last step was an AI edit in the focused garden.

The top bar shows activity for three minutes after a call. **Stop agent** dismisses its pending proposal and disables both interfaces for this tab session. It doesn't disable browser extensions.

## Step by step

The panel shows the whole round trip on one screen: **1 Copy your request → 2 Paste it
into ChatGPT, Claude or Gemini → 3 Paste the reply here**.

1. Open your garden and choose the **Ask AI** tab (on a phone it's in the bottom bar; the
   ⋯ menu also has **Ask an AI (copy and paste)…**).
2. Say what you want. Tap a ready-made ask or type your own:
   - Make the back bed more shade tolerant
   - Add a bird bath and a bench
   - Swap anything that isn't deer resistant
   - More flowers in September
   - Check my plan (no changes)
3. Press **Copy my request** (it shows **✓ Copied** right next to the button). Open **See
   exactly what gets copied** (closed by default) if you want to read it first: it describes your beds, plants, sizes (in metres) and the plants the app knows
   about. It leaves out saved personal details and photos. Check your own words before sharing.
4. Tap **Open ChatGPT**, **Open Claude** or **Open Gemini** (plain links in a new tab; no
   sign-in or connection from this app). Start a new chat, paste the request and send it.
5. Copy the whole answer. Chatty text around it is fine; the app finds the part it needs.
6. Paste it into **Paste the AI reply** and press **Check the changes**.
7. Read the preview: every change listed (green = added, red = removed, amber = changed,
   also outlined on the plan, which pans and zooms so the changes sit above the preview
   card), and a before → after table for plants, cost range, planted area, lawn and things
   to check (the same count as the Checks tab badge). Press **Apply changes** or
   **Reject**.

## What the app checks before showing a preview

- The answer must contain one JSON object (or a list) of commands. Code fences, prose,
  curly quotes and trailing commas are tolerated.
- Only these commands are allowed: `placePlant`, `drawDrift`, `fillMatrix`, `scatter`,
  `swapSpecies`, `removeItem`, `moveItem`, `rotateItem`, `reshapeItem`, `resizeObject`,
  `updateItem`, `reorderItem`, `placeObject`, `addBed`,
  `applyStyle`, `applyStarter`, `addNote`. Site facts (your lot, house, sun and soil) can't be changed by
  an AI reply. At most 60 commands.
- Plant names are resolved like the **Name a plant** search: exact ids, common names,
  Latin names and synonyms, with typos. Anything that isn't in the Michigan list, or is
  ambiguous, is refused with a plain message (and the closest names).
- New ids are made unique; object names like "bird bath" are mapped to the object list.
- Every command is checked against the JSON Schema (`packages/schemas/json/command.schema.json`)
  and then dry-run in the engine, one by one, so a failure names the change that broke.
- The request carries a revision code. If you edited the plan after copying it, the
  preview warns that the answer was written for an earlier version.

If a reply is refused, press **Copy a fix-it message for the AI** and paste that into the
same chat.

## Same result as doing it by hand

AI changes run through the same command layer as every tap, so the same change made by
touch and by paste gives identical plant counts, costs and warnings. The end-to-end test
`apps/web/e2e/acceptance.spec.ts` checks exactly that.

## Expert: your own API key

Under **Expert: use my own API key** you can send the request straight to any
OpenAI-compatible chat endpoint with your own key. It is off unless you fill it in. The key
stays in your browser (only saved if you tick **Remember on this device**) and is sent only
to the address you entered, only when you press **Ask with my key**. You pay that service
for what you use. The app never ships with a key.

Claude subscriptions can't be used inside third-party apps, and "Sign in with ChatGPT"
needs OpenAI's approval for hosted apps, so neither is offered. Copy and paste works with
every chat AI.

## For developers

- `apps/web/src/core/ai.ts`: `buildBrief`, `parseReply`, `diffPlans`, `previewCommands`,
  `askWithKey` (pure; unit-tested in `apps/web/test/ai.test.ts`).
- `apps/web/src/core/names.ts`: the name resolver and local plant suggestions.
- `apps/web/src/app/AskAI.tsx`: the panel and the preview card.
- Fixture: `apps/web/e2e/fixtures/ai-reply-new-garden.txt`.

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
