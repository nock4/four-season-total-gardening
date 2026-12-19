# Where to buy Michigan native plants

Checked December 18, 2026. The [directory and source ledger](../../regions/us-mi-se/buy/nurseries.json) has 25 Michigan sellers and recurring sales. Each record links the public shop or organizer (`url`) and the pages used to check the location, products and visiting or pickup arrangements (`sources`). We opened those links and read the pages or PDFs. No inquiries or purchases. Some sites restrict automated readers; the Harris, Chippewa and Ottawa pages loaded through a web reader.

We used grower and organizer pages, district order forms and the [Wild Ones River City August directory](https://rivercitygrandrapids.wildones.org/wp-content/uploads/sites/21/2026/08/2026-MI-NATIVE-PLANT-SOURCES_revised-8-13-26.pdf) for towns and past sale dates. The city is a base or sale town, not necessarily a walk-in location. Check dates each year. A sale in 2026 does not guarantee the same schedule next year. Mail order includes sellers that also offer pickup. Wholesale growers appear only if the public can buy.

On December 19, 2026 we checked the [Wild Ones River City chapter homepage](https://rivercitygrandrapids.wildones.org/) and linked there instead of the 2024 fundraiser page. The June dates are historical, not an announcement of the next sale.

## Catalog evidence

Six public retail lists yielded 373 seller–species pairs for 85 distinct pack species. The `catalog.url` beside each ID list is the evidence, dated separately. Sources: New Leaf Natives and Wildtype 2027 retail PDFs, Hidden Savanna and Michigan Wildflower Farm 2026 price or seed PDFs, Bendy Stem Farm’s shop and Black Cap Farm’s species list. A seed listing counts as seed, not a live plant. These are examples, not an exhaustive inventory.

To refresh, extract the visible catalog text (for PDFs, `pdftotext -layout`), collapse whitespace and compare whole scientific names against the pack, ignoring case. Skip variety-only and cultivar-only listings. Save unique pack IDs, not descriptions or prices. Never match by common name, infer from a genus or count a passing mention in growing advice. No badge for event flyers or unreadable or unchecked catalogs. Missing matches say nothing about stock. Recheck each link before changing dates and run `pnpm exec vitest run apps/web/test/buy.test.ts`.

## Location and privacy

The Michigan pack is statewide, not a ZIP code. The app uses broad map bands from a garden’s saved aerial coordinates when available, not a distance calculation. With no location it shows all regions. The directory is bundled. No site lookups, tracking or location sharing are needed. External links open only on request.
