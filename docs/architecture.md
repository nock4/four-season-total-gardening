# Architecture (phase 0)

```text
packages/schemas   TypeBox source of truth -> TS types + JSON Schema files (v1)
       |
packages/engine    geometry (clipper), quantities, validation rules, command executor (undo)
       |
regions/us-mi-se   species, styles, local rules (data only)
       |
packages/render3d  project -> three.js scene; species -> TreeGen preset adapter
       |
apps/web           Vite app (phase 0: demo yard viewer)
```

- The engine is pure and deterministic: same project + same seed = same output. All
  randomness goes through `createRng(seed)`.
- One command layer for every front door (canvas, wizard, AI copy-paste, MCP later).
- Later phases add Cloudflare (Workers, D1, Durable Objects, R2) for accounts, sharing and
  real-time editing; nothing in phase 0 needs a server.
