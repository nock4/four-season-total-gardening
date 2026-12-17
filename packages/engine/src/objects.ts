/** Placed objects (bench, path, patio, fence...): footprints from the region's object types. */
import type { ObjectType, PlacedObject, Vec2 } from '@fstg/schemas';

const num = (o: PlacedObject, k: string): number | undefined => {
  const v = o.params?.[k];
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : undefined;
};

/** Plan size of an object: width (along its length) and depth, after params. */
export function objectSize(o: PlacedObject, t: ObjectType | undefined): { w: number; d: number } {
  const w = num(o, 'length') ?? num(o, 'width') ?? t?.footprint.width ?? 1;
  const d = num(o, 'depth') ?? t?.footprint.depth ?? 1;
  if (t?.footprint.shape === 'circle') {
    const r = num(o, 'diameter') ?? w;
    return { w: r, d: num(o, 'diameter') ?? d };
  }
  return { w, d };
}

/** Footprint polygon on the plan (metres). Rotation is counter-clockwise like rotateItem. */
export function objectFootprint(o: PlacedObject, t: ObjectType | undefined): Vec2[] {
  const { w, d } = objectSize(o, t);
  const cos = Math.cos(o.rotation);
  const sin = Math.sin(o.rotation);
  // y grows south, so counter-clockwise on the plan uses the same sense as the executor
  const place = (dx: number, dy: number): Vec2 => [
    o.at[0] + dx * cos + dy * sin,
    o.at[1] - dx * sin + dy * cos,
  ];
  if (t?.footprint.shape === 'circle') {
    const out: Vec2[] = [];
    for (let i = 0; i < 24; i++) {
      const a = (2 * Math.PI * i) / 24;
      out.push(place((w / 2) * Math.cos(a), (d / 2) * Math.sin(a)));
    }
    return out;
  }
  return [place(-w / 2, -d / 2), place(w / 2, -d / 2), place(w / 2, d / 2), place(-w / 2, d / 2)];
}
