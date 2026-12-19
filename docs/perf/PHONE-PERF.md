# Phone performance and accessibility

Startup JavaScript fell from 291,129 to 171,766 gzip bytes. The first visit to the editor now costs an extra request for code. In the cold-cache test, opening the demo and switching to 3D both took longer. The first-run flow stayed about the same.

| Stage                     | Before (ms) | After (ms) | JS / CSS / fonts / images before (gzip bytes) | After (gzip bytes)            |
| ------------------------- | ----------: | ---------: | --------------------------------------------- | ----------------------------- |
| Start interactive         |        1079 |        968 | 291129 / 23594 / 58188 / 3389                 | 171766 / 23655 / 58188 / 3389 |
| Design my yard to summary |        2281 |       2322 | 0 / 0 / 13099 / 598040                        | 0 / 0 / 13099 / 376185        |
| Demo from start           |         390 |        985 | 0 / 0 / 25572 / 0                             | 115867 / 0 / 25572 / 62928    |
| First 3D from summary     |        1900 |       2331 | 632520 / 0 / 25572 / 62928                    | 752617 / 0 / 25572 / 57439    |

Lighthouse 12.8.2 mobile on start: performance 88 → 95, LCP 3169 → 2702 ms, CLS 0 → 0, TBT 0 → 0. LCP still exceeds 2500 ms.

## Method

One lab sample per path, not field data. Compare 280ae45 with O4 using Vite production preview, Playwright Chromium, 390 × 844 touch viewport at 1× pixel density, CDP 4× CPU slowdown, 150 ms latency and 9 Mbps download. Lighthouse used its own mobile defaults. A high-density phone can select larger photos.

Time navigation to a trial click on Design my yard. From there choose the small drawing, place one bed, then Shade, Heavy clay, Woodland and Some. Stop at the summary line. Time See it in 3D until the viewer reports ready. In a separate fresh context time Explore the demo yard to visible plan SVG. Timings include automated clicks but exclude the network idle wait between stages. Count unique asset URLs requested through network idle, charging each only to its first stage. Sizes use Node gzip on production files, not response headers or actual wire bytes.

The route probe blocks service workers to isolate page requests. The offline installer still downloads the split chunks and tree generator in the background, so the JS reduction is for startup execution and page requests, not total cellular usage. The optional Weeds trial remains on demand. The offline test waits for control, disconnects, reloads, opens the demo, reopens its saved copy and checks plants and 3D.

## Accessibility

The Playwright axe-core tests scan start, address, lot choices, placement, four questions, summary, editor and plant card on phone and desktop. No serious or critical findings remained. The tests use the keyboard to place and move a bed. They do not replace an iPhone VoiceOver walkthrough.
