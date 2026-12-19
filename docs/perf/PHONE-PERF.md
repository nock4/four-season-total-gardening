# Phone performance and accessibility

## O5: warm the next view

Same O4 probe and network-idle boundaries. The demo and 3D met the 500 ms and 2 s targets after idle. Start was slower in this sample, missing the no-regression target.

| Stage                     | O4 ms | O5 ms | O5 JS first requested through idle (gzip bytes) |
| ------------------------- | ----: | ----: | ----------------------------------------------: |
| Start interactive         |  1027 |  1165 |                                          295296 |
| Design my yard to summary |  2352 |  2469 |                                          636750 |
| Demo from start           |  1060 |   462 |                                               0 |
| First 3D from summary     |  2486 |  1611 |                                               0 |

The initial HTML still needs only main and Michigan (169,865 gzip bytes vs 169,480). After paint we allow 150 ms before scheduling the editor, including AskAI, at idle. The summary loads the viewer and engine together. The probe counts these requests against the preceding stage, but excludes its idle wait from click times. Tapping immediately can still cost a download. Save-Data, 2g and slow-2g skip both warm-ups where the browser exposes connection hints. This does not change offline installation. Lighthouse figures below are historical.

## O4: split the editor

Startup JavaScript fell from 291,129 to 169,480 gzip bytes. The first visit to the editor now costs extra requests for code. In the cold-cache test, opening the demo and switching to 3D both took longer. The first-run flow stayed about the same.

| Stage                     | Before (ms) | After (ms) | JS / CSS / fonts / images before (gzip bytes) | After (gzip bytes)            |
| ------------------------- | ----------: | ---------: | --------------------------------------------- | ----------------------------- |
| Start interactive         |        1079 |       1027 | 291129 / 23594 / 58188 / 3389                 | 169480 / 23655 / 58188 / 3389 |
| Design my yard to summary |        2281 |       2352 | 0 / 0 / 13099 / 598040                        | 0 / 0 / 13099 / 376185        |
| Demo from start           |         390 |       1060 | 0 / 0 / 25572 / 0                             | 124121 / 0 / 25572 / 62928    |
| First 3D from summary     |        1900 |       2486 | 632520 / 0 / 25572 / 62928                    | 760873 / 0 / 25572 / 57439    |

Lighthouse 12.8.2 mobile on start: performance 88 → 96, LCP 3169 → 2552 ms, CLS 0 → 0, TBT 0 → 0. LCP still exceeds 2500 ms.

## Method

One lab sample per path, not field data. Compare 280ae45 with O4 using Vite production preview, Playwright Chromium, 390 × 844 touch viewport at 1× pixel density, CDP 4× CPU slowdown, 150 ms latency and 9 Mbps download. Lighthouse used its own mobile defaults. A high-density phone can select larger photos.

Time navigation to a trial click on Design my yard. From there choose the small drawing, place one bed, then Shade, Heavy clay, Woodland and Some. Stop at the summary line. Time See it in 3D until the viewer reports ready. In a separate fresh context time Explore the demo yard to visible plan SVG. Timings include automated clicks but exclude the network idle wait between stages. Count unique asset URLs requested through network idle, charging each only to its first stage. Sizes use Node gzip on production files, not response headers or actual wire bytes.

The route probe blocks service workers to isolate page requests. The offline installer still downloads the split chunks and tree generator in the background, so the JS reduction is for startup execution and page requests, not total cellular usage. The optional Weeds trial remains on demand. The offline test waits for control, disconnects, reloads, opens the demo, reopens its saved copy and checks plants and 3D.

## Accessibility

The Playwright axe-core tests scan start, address, lot choices, placement, four questions, summary, editor and plant card on phone and desktop. No serious or critical findings remained. The tests use the keyboard to place and move a bed. They do not replace an iPhone VoiceOver walkthrough.
