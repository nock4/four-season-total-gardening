# Ask an AI (copy and paste)

You don't need AI to finish a garden in Four Season Total Gardening. This optional step
lets you use the chat AI you already have (ChatGPT, Claude or Gemini, free or paid) to
suggest changes. The app makes no network calls for it: you copy a question, paste it into
your chat, and paste the answer back. Nothing changes until you press **Apply**, and one
Undo takes it all back.

## Step by step

1. Open your garden and choose the **Ask AI** tab (on a phone it's in the bottom bar; the
   ⋯ menu also has **Ask an AI (copy and paste)…**).
2. Say what you want. Tap a ready-made ask or type your own:
   - Make the back bed more shade tolerant
   - Add a bird bath and a bench
   - Swap anything that isn't deer resistant
   - More flowers in September
   - Check my plan (no changes)
3. Press **Copy the question**. Open **See exactly what gets copied** if you want to read
   it first: it describes your beds, plants, sizes (in metres) and the plants the app knows
   about. It has no address, name or photos.
4. Start a new chat at [ChatGPT](https://chatgpt.com/), [Claude](https://claude.ai/) or
   [Gemini](https://gemini.google.com/). Paste the question and send it.
5. Copy the whole answer. Chatty text around it is fine; the app finds the part it needs.
6. Paste it into **Paste the AI reply** and press **Check the changes**.
7. Read the preview: what gets added, removed and changed (also outlined on the plan in
   green, red and amber), plant count and cost before → after, and any new things to
   check. Press **Apply changes** or **Reject**.

## What the app checks before showing a preview

- The answer must contain one JSON object (or a list) of commands. Code fences, prose,
  curly quotes and trailing commas are tolerated.
- Only these commands are allowed: `placePlant`, `drawDrift`, `fillMatrix`, `scatter`,
  `swapSpecies`, `removeItem`, `moveItem`, `rotateItem`, `placeObject`, `addBed`,
  `applyStyle`, `addNote`. Site facts (your lot, house, sun and soil) can't be changed by
  an AI reply. At most 60 commands.
- Plant names are resolved like the **Name a plant** search: exact ids, common names,
  Latin names and synonyms, with typos. Anything that isn't in the Michigan list, or is
  ambiguous, is refused with a plain message (and the closest names).
- New ids are made unique; object names like "bird bath" are mapped to the object list.
- Every command is checked against the JSON Schema (`packages/schemas/json/command.schema.json`)
  and then dry-run in the engine, one by one, so a failure names the change that broke.
- The question carries a revision code. If you edited the plan after copying it, the
  preview warns that the answer was written for an earlier version.

If a reply is refused, press **Copy a fix-it message for the AI** and paste that into the
same chat.

## Same result as doing it by hand

AI changes run through the same command layer as every tap, so the same change made by
touch and by paste gives identical plant counts, costs and warnings. The end-to-end test
`apps/web/e2e/acceptance.spec.ts` checks exactly that.

## Expert: your own API key

Under **Expert: use my own API key** you can send the question straight to any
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
