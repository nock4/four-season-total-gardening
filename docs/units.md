# Units and coordinates

- **One internal unit: metres.** Lengths, heights, spacing, crown diameters and path widths
  are metres. Areas are square metres. Densities are plants per square metre.
- **Plan coordinates:** `[x, y]`, x grows east, y grows south. North is up on every plan
  (the same direction as screen/SVG coordinates, so the plan editor needs no flip).
- **3D:** three.js X = plan x, three.js Z = plan y, Y is up. Ground is Y = 0.
- **Feet only at the edges.** The UI may show feet; imports from feet-based tools convert
  once on the way in with `ftToM` from `@fstg/schemas` (exact international foot,
  1 ft = 0.3048 m). Never store feet in a project.
- **Angles:** radians, counter-clockwise on the plan.
- **Plant counts are unit-free:** count = area x density, so a plan converted from feet
  gives the same counts (the golden tests rely on this).
