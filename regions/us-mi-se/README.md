# Region pack: Michigan (`us-mi-se`, alias `us-mi`)

The pack started with the south-east counties and now covers the whole state (Upper Peninsula,
northern and southern Lower Peninsula; see `coverage.subAreas` in `manifest.json`). It keeps the
id `us-mi-se` because saved projects and the web app refer to it; `us-mi` is listed as an alias.
Renaming the folder and package would break every saved project for no gain at this stage.
Species added by the data loop carry a `distribution` block (voucher counties and peninsula flags)
so the app can filter to a county.

The first region pack. Species traits, garden styles and local rules live here as data.
See `docs/region-packs.md` for the format.
