/**
 * Validation rules (port of the prototype kit's check, generalised):
 * geometry, quantities, sight zones, overhead-wire height bands, road-edge heights,
 * rain-garden basins, light/water/soil fit and bloom spread.
 */
import type { Issue, Project, RegionRule, ValidationReport, Vec2 } from '@fstg/schemas';
import {
  area,
  buffer,
  bufferLine,
  contains,
  difference,
  disk,
  distanceToLine,
  distanceToShape,
  exterior,
  intersection,
  isSimple,
  minRotatedRect,
  pointOnSurface,
  ringLength,
  ringLengthInside,
  shapeOf,
  union,
  type Shape,
  bbox,
  outerRings,
} from './geom';
import { compute, pathStones, speciesOf, totals, type Computed } from './compute';
import { K } from './constants';
import { starterFits } from './style';
import { USER_PLANT_LABEL, withUserPlants, type EngineContext, type SpeciesTraits } from './traits';

const f1 = (n: number) => n.toFixed(1);
const f2 = (n: number) => n.toFixed(2);

function rule<T extends RegionRule['kind']>(
  ctx: EngineContext,
  kind: T,
): Extract<RegionRule, { kind: T }> | undefined {
  return ctx.rules.find((r) => r.kind === kind) as Extract<RegionRule, { kind: T }> | undefined;
}

/** Height limit at a point from the overhead-wire bands, or null when unrestricted. */
export function wireLimit(
  p: Project,
  ctx: EngineContext,
  at: Vec2,
): { limit: number | null; distance: number | null } {
  const wires = p.site.utilities.filter((u) => u.kind === 'overheadWire' && u.line);
  if (!wires.length) return { limit: null, distance: null };
  const d = Math.min(...wires.map((w) => distanceToLine(at, w.line!)));
  const bands = rule(ctx, 'overheadWireBands')?.bands ?? [];
  for (const b of bands) if (d <= b.within) return { limit: b.maxHeight, distance: d };
  return { limit: null, distance: d };
}

export interface SiteConditions {
  sunHours: number | undefined;
  moisture: string | undefined;
  texture: string | undefined;
}

export function conditionsAt(p: Project, at: Vec2): SiteConditions {
  const s = p.site;
  const sun = s.sun.find((z) => contains(shapeOf(z.polygon), at))?.sunHours ?? s.defaults.sunHours;
  let moisture = s.moisture.find((z) => contains(shapeOf(z.polygon), at))?.moisture;
  if (!moisture && p.planting.rainGardens.some((r) => contains(shapeOf(r.polygon), at)))
    moisture = 'wet';
  moisture ??= s.defaults.moisture;
  const texture =
    s.soil.find((z) => contains(shapeOf(z.polygon), at))?.texture ?? s.defaults.texture;
  return { sunHours: sun, moisture, texture };
}

/** Hard fit: would this species trigger a light or water warning here? */
export function fitsHere(s: SpeciesTraits, c: SiteConditions): boolean {
  if (c.sunHours !== undefined) {
    if (s.minSunHours !== undefined && c.sunHours < s.minSunHours) return false;
    if (s.lightLevels && !s.lightLevels.includes('full') && c.sunHours >= 6) return false;
  }
  if (c.moisture && s.waterLevels && !s.waterLevels.includes(c.moisture)) return false;
  return true;
}

/** Fewer fitting natives than this in the list for a bed's light and water: say so. */
export const FEW_KINDS = 8;

/** A starter plan with fewer fitting natives than this says so in Checks. */
export const STARTER_MIN_KINDS = 6;

/** Natives in the list that suit a spot's light and water (any soil). */
export function fittingNatives(ctx: EngineContext, c: SiteConditions): SpeciesTraits[] {
  return Object.values(ctx.species)
    .filter((s) => s.regionNative && fitsHere(s, c))
    .sort((a, b) => a.commonName.localeCompare(b.commonName));
}

const lightWords = (h: number | undefined) =>
  h === undefined ? 'this light' : h < 4 ? 'shade' : h < 6 ? 'part shade' : 'full sun';

/** Light / water / soil fit for one species at one spot. */
export function fitIssues(
  sp: SpeciesTraits,
  cond: SiteConditions,
  label: string,
  itemId: string,
): Issue[] {
  const out: Issue[] = [];
  const w = (code: string, message: string): Issue => ({
    code,
    severity: 'warning',
    message,
    itemId,
  });
  if (cond.sunHours !== undefined && sp.minSunHours !== undefined && cond.sunHours < sp.minSunHours)
    out.push(
      w(
        'W_LIGHT',
        `${label} wants ${sp.minSunHours}+ hours of sun; this spot gets about ${cond.sunHours}`,
      ),
    );
  if (
    cond.sunHours !== undefined &&
    sp.lightLevels &&
    !sp.lightLevels.includes('full') &&
    cond.sunHours >= 6
  )
    out.push(
      w('W_LIGHT', `${label} prefers shade or part shade; this spot gets ${cond.sunHours} hours`),
    );
  if (cond.moisture && sp.waterLevels && !sp.waterLevels.includes(cond.moisture))
    out.push(
      w(
        'W_WATER',
        `${label} wants ${sp.waterLevels.join('/')} soil; this spot is ${cond.moisture}`,
      ),
    );
  if (cond.texture && sp.textures && !sp.textures.includes(cond.texture))
    out.push(
      w('W_SOIL', `${label} grows best in ${sp.textures.join('/')}; this spot is ${cond.texture}`),
    );
  return out;
}

function speciesIdsUsed(p: Project): string[] {
  const pl = p.planting;
  return [
    ...pl.drifts.map((d) => d.speciesId),
    ...pl.matrix.map((m) => m.speciesId),
    ...pl.woody.map((w) => w.speciesId),
    ...pl.scatter.map((s) => s.speciesId),
    ...pl.plants.map((x) => x.speciesId),
  ];
}

export function validate(p: Project, packCtx: EngineContext): ValidationReport {
  const ctx = withUserPlants(packCtx, p);
  const issues: Issue[] = [];
  const E = (code: string, message: string, itemId?: string) =>
    issues.push({ code, severity: 'error', message, ...(itemId ? { itemId } : {}) });
  const W = (code: string, message: string, itemId?: string) =>
    issues.push({ code, severity: 'warning', message, ...(itemId ? { itemId } : {}) });
  const I = (code: string, message: string, itemId?: string) =>
    issues.push({ code, severity: 'info', message, ...(itemId ? { itemId } : {}) });

  for (const id of speciesIdsUsed(p))
    if (!ctx.species[id]) E('E_SPECIES', `unknown species id "${id}"`);
  if (issues.length) return { ok: false, issues, totals: null };

  const used = new Set(speciesIdsUsed(p));
  for (const id of [...used].sort()) {
    const s = speciesOf(ctx, id);
    if (s.regionNative) continue;
    if (s.nativityLabel === USER_PLANT_LABEL) {
      I(
        'I_USER_PLANT',
        `${s.commonName} is your own entry: not reviewed and not counted as native.`,
      );
      continue;
    }
    if (s.nativityStatus === 'us-native' || ctx.allowNonNative?.includes(id))
      I(
        'I_NOT_REGION_NATIVE',
        `${s.commonName}: ${s.nativityLabel ?? 'not native to this region'}`,
      );
    else W('W_NOT_NATIVE', `${s.commonName} is not native here`);
  }
  for (const d of p.planting.drifts)
    if (!isSimple(d.polygon)) E('E_GEOM', `drift ${d.id} outline crosses itself`, d.id);

  const c: Computed = compute(p, ctx);
  const { hard, region } = c;
  const sightZones = p.site.sightZones.map((z) => ({
    shape: shapeOf(z.polygon),
    max: z.maxHeight,
  }));
  const roadRule = rule(ctx, 'roadEdgeHeight');
  const edge: Shape | null =
    roadRule && p.site.roadEdge
      ? intersection(bufferLine(p.site.roadEdge, roadRule.depth), region)
      : null;
  const shrubCanopies = union(
    c.shrubs.map((w) => disk(w.at, speciesOf(ctx, w.speciesId).spread / 2)),
  );
  const shade = union(c.trees.map((t) => disk(t.at, t.crown / 2)));
  const sightHits = (sh: Shape, h: number) =>
    sightZones
      .filter((z) => h > z.max)
      .map((z) => area(intersection(sh, z.shape)))
      .filter((a) => a > K.SIGHT_TOL);

  // overlaps
  for (let a = 0; a < c.drifts.length; a++)
    for (let b = a + 1; b < c.drifts.length; b++) {
      const da = c.drifts[a]!;
      const db = c.drifts[b]!;
      const ov = area(intersection(da.shape, db.shape));
      if (ov > K.AREA_TOL)
        E('E_OVERLAP', `drifts ${da.id} and ${db.id} overlap by ${f2(ov)} m²`, db.id);
    }

  const aspects: number[] = [];
  const shares: number[] = [];
  for (const d of c.drifts) {
    const s = speciesOf(ctx, d.speciesId);
    const g = d.shape;
    const name = `${s.commonName} ${d.count} (${d.id})`;
    const onHard = area(intersection(g, hard));
    if (onHard > K.AREA_TOL) E('E_HARDSCAPE', `${name} overlaps paving by ${f2(onHard)} m²`, d.id);
    const outside = area(difference(g, region));
    if (outside > K.AREA_TOL)
      E('E_OUTSIDE', `${name} extends ${f2(outside)} m² outside the lot`, d.id);
    const underPath = area(intersection(g, c.pathUnion));
    if (underPath > K.PATH_UNDER) W('W_PATH', `${name} has ${f2(underPath)} m² under a path`, d.id);
    const core = buffer(g, -K.HALF_MIN_WIDTH);
    if (!core.length || area(core) === 0)
      E('E_WIDTH', `${name} is narrower than ${f2(2 * K.HALF_MIN_WIDTH)} m everywhere`, d.id);
    else {
      const opened = area(buffer(core, K.HALF_MIN_WIDTH)) / d.area;
      if (opened < K.THIN_SHARE)
        W('W_THIN', `${name}: only ${Math.floor(opened * 100)}% of its area is wide enough`, d.id);
    }
    const expected = d.area / (s.spacing * s.spacing);
    const ratio = expected ? d.count / expected : 99;
    if (ratio < K.COUNT_RATIO_MIN || ratio > K.COUNT_RATIO_MAX)
      E(
        'E_COUNT',
        `${name}: ${d.count} plants for ${f1(d.area)} m² at ${f2(s.spacing)} m spacing (expected about ${Math.round(expected)})`,
        d.id,
      );
    if (d.count < K.DRIFT_MIN || d.count > K.DRIFT_MAX)
      E('E_DRIFTSIZE', `${name}: drifts should be ${K.DRIFT_MIN}-${K.DRIFT_MAX} plants`, d.id);
    for (const a of sightHits(g, s.maxHeight))
      E(
        'E_SIGHT',
        `${name} (${f2(s.maxHeight)} m in flower) has ${f2(a)} m² in a sight zone`,
        d.id,
      );
    if (edge && roadRule && s.maxHeight > roadRule.maxHeight) {
      const a = area(intersection(g, edge));
      if (a > K.ROW_TOL)
        W('W_ROWEDGE', `${name} is ${f2(a)} m² inside the road-edge strip (check your city)`, d.id);
    }
    if (c.rain.length && K.DRY_WETLAND_CODES.includes(s.wetlandIndicator as 'UPL')) {
      const a = area(intersection(g, c.rain));
      if (a > K.BASIN_TOL)
        E('E_BASIN', `${name} is a dry-ground plant with ${f2(a)} m² in a rain-garden basin`, d.id);
    }
    const underObj = area(intersection(g, c.blocked));
    if (underObj > K.PATH_UNDER)
      W('W_OBJECT', `${name} has ${f2(underObj)} m² under a placed object`, d.id);
    const underShrub = area(intersection(g, shrubCanopies));
    if (underShrub > K.SHRUB_TOL)
      W('W_SHRUB', `${name} sits ${f2(underShrub)} m² under a shrub`, d.id);
    const [long, short] = minRotatedRect(g);
    const aspect = long / Math.max(K.MIN_RECT_SIDE, short);
    aspects.push(aspect);
    const ring = exterior(g);
    // only drifts whose box comes within the shared-edge buffer can share an edge
    const [bx0, by0, bx1, by1] = bbox(outerRings(g).flat());
    const near = (o: (typeof c.drifts)[number]) => {
      const [ox0, oy0, ox1, oy1] = bbox(outerRings(o.shape).flat());
      const m = K.SHARED_BUFFER + 0.01;
      return ox0 <= bx1 + m && ox1 >= bx0 - m && oy0 <= by1 + m && oy1 >= by0 - m;
    };
    const others = union(c.drifts.filter((o) => o !== d && near(o)).map((o) => o.shape));
    const len = ringLength(ring);
    const shared =
      others.length && len ? ringLengthInside(ring, buffer(others, K.SHARED_BUFFER)) / len : 0;
    shares.push(shared);
    if (shared < K.SHARED_MIN)
      W('W_PILL', `${name} is isolated (shares no edge with another drift)`, d.id);
    if (aspect < K.BLOB_ASPECT)
      W('W_BLOB', `${name} is blob-shaped (aspect ${f1(aspect)}); long sweeps read better`, d.id);
    if (s.lightLevels?.length === 1 && s.lightLevels[0] === 'full' && d.area) {
      if (area(intersection(g, shade)) / d.area > 0.5)
        W('W_SHADE', `${name} is a sun plant mostly under a tree crown`, d.id);
    }
    issues.push(...fitIssues(s, conditionsAt(p, pointOnSurface(g)), name, d.id));
  }

  for (const m of c.matrix) {
    const s = speciesOf(ctx, m.speciesId);
    for (const a of sightHits(m.shape, s.maxHeight))
      E('E_SIGHT', `matrix ${s.commonName} covers ${f2(a)} m² of a sight zone`, m.id);
    if (edge && roadRule && s.maxHeight > roadRule.maxHeight) {
      const a = area(intersection(m.shape, edge));
      if (a > K.ROW_TOL)
        W('W_ROWEDGE', `matrix ${s.commonName} covers ${f2(a)} m² of the road-edge strip`, m.id);
    }
    if (c.rain.length && K.DRY_WETLAND_CODES.includes(s.wetlandIndicator as 'UPL')) {
      const a = area(intersection(m.shape, c.rain));
      if (a > K.BASIN_TOL)
        E('E_BASIN', `matrix ${s.commonName} (dry ground) covers ${f2(a)} m² of a basin`, m.id);
    }
    if (m.area)
      issues.push(
        ...fitIssues(s, conditionsAt(p, pointOnSurface(m.shape)), `matrix ${s.commonName}`, m.id),
      );
  }

  const hardCore = buffer(hard, -K.HARD_ERODE);
  const regionGrown = buffer(region, K.REGION_GROW);
  const fitSeen = new Set<string>();
  for (const pt of [...c.shrubs, ...c.points]) {
    const s = speciesOf(ctx, pt.speciesId);
    const where = `${pt.kind} ${s.commonName} at (${f1(pt.at[0])}, ${f1(pt.at[1])})`;
    if (contains(hardCore, pt.at)) E('E_HARDSCAPE', `${where} is on paving`, pt.id);
    if (!contains(regionGrown, pt.at)) E('E_OUTSIDE', `${where} is outside the lot`, pt.id);
    const r = pt.kind === 'woody' ? s.spread / 2 : 0;
    for (const z of sightZones)
      if (s.maxHeight > z.max && distanceToShape(z.shape, pt.at) <= Math.max(r, 0.003))
        E('E_SIGHT', `${where} (${f2(s.maxHeight)} m) is in a sight zone`, pt.id);
    if (
      c.rain.length &&
      K.DRY_WETLAND_CODES.includes(s.wetlandIndicator as 'UPL') &&
      contains(c.rain, pt.at)
    )
      E('E_BASIN', `${where} (dry ground) is inside a rain-garden basin`, pt.id);
    const key = `${pt.id}:${pt.speciesId}`;
    if (!fitSeen.has(key)) {
      fitSeen.add(key);
      issues.push(...fitIssues(s, conditionsAt(p, pt.at), where, pt.id));
    }
  }

  const wireChecks = [
    ...c.shrubs.map((w) => ({
      kind: 'shrub',
      id: w.id,
      speciesId: w.speciesId as string | undefined,
      at: w.at,
      height: undefined as number | undefined,
      tree: null as Computed['trees'][number] | null,
    })),
    ...c.trees.map((t) => ({
      kind: 'tree',
      id: t.id,
      speciesId: t.speciesId,
      at: t.at,
      height: t.height,
      tree: t,
    })),
  ];
  for (const it of wireChecks) {
    const s = it.speciesId ? ctx.species[it.speciesId] : undefined;
    const h = it.height ?? s?.height;
    const label = s?.commonName ?? 'tree';
    const { limit, distance } = wireLimit(p, ctx, it.at);
    if (h !== undefined && limit !== null && h > limit)
      E(
        'E_WIRE_HEIGHT',
        `${it.kind} ${label} ${f1(distance!)} m from the wires grows ${f1(h)} m (limit ${f1(limit)} m, check your utility)`,
        it.id,
      );
    else if (distance !== null && h !== undefined)
      I('I_WIRE', `${it.kind} ${label}: ${f1(distance)} m from wires, ${f1(h)} m mature`, it.id);
    if (it.tree && c.house.length) {
      const dw = distanceToShape(c.house, it.at);
      if (dw < it.tree.crown / 2) {
        if (it.tree.existing)
          I('I_WALL', `existing ${label} crown overhangs the house; keep pruning as now`, it.id);
        else
          E(
            'E_WALL',
            `${label} crown (${f1(it.tree.crown)} m) reaches the house (trunk ${f1(dw)} m off the wall)`,
            it.id,
          );
      }
    }
  }

  for (const o of c.objects) {
    const out = area(difference(o.shape, buffer(region, K.REGION_GROW)));
    if (out > K.AREA_TOL) W('W_OBJECT_OUTSIDE', `${o.typeId} ${o.id} sticks out of the lot`, o.id);
    if (ctx.objects && !ctx.objects[o.typeId])
      W('W_OBJECT_TYPE', `${o.id}: unknown object type "${o.typeId}"`, o.id);
  }
  const t = totals(p, ctx, c);
  if (t.stones > K.MAX_STONES)
    E('E_STONES', `${t.stones} stepping stones (keep under ${K.MAX_STONES} per yard)`);
  for (const path of p.planting.paths) {
    if (path.kind !== 'stones') continue;
    const st = pathStones(path.line, path.step ?? K.DEFAULT_STONE_STEP).find((q) =>
      contains(hardCore, q),
    );
    if (st) W('W_STONE', `stepping stone at (${f1(st[0])}, ${f1(st[1])}) is on paving`, path.id);
  }
  if (t.areas.remainder > K.REMAINDER_WARN)
    W('W_REMAINDER', `${f1(t.areas.remainder)} m² of the yard is not bed, lawn, path or paving`);
  if (used.size) {
    const gaps = K.BLOOM_SEASON.filter((mo) => !t.bloomMonths[mo - 1]);
    if (gaps.length) W('W_BLOOM_GAP', `nothing in flower in month(s) ${gaps.join(', ')}`);
  }
  // beds whose light and water suit only a few plants in the list: say so plainly, so a
  // one- or two-plant bed is explained rather than looking like a mistake
  const said = new Set<string>();
  for (const b of p.planting.beds) {
    const cond = conditionsAt(p, pointOnSurface(shapeOf(b.polygon)));
    const k = `${cond.sunHours}|${cond.moisture}`;
    if (said.has(k)) continue;
    const fit = fittingNatives(ctx, cond);
    if (fit.length >= FEW_KINDS) continue;
    said.add(k);
    const where = `${lightWords(cond.sunHours)}${cond.moisture ? ` with ${cond.moisture === 'wet' ? 'ground that stays wet' : `${cond.moisture} ground`}` : ''}`;
    I(
      'I_FEW_KINDS',
      `Only ${fit.length} plant${fit.length === 1 ? '' : 's'} in the Michigan list so far suit${fit.length === 1 ? 's' : ''} ${where}${fit.length ? ` (${fit.map((s) => s.commonName).join(', ')})` : ''}, so beds like ${b.label ?? b.id} use few kinds. More plants are being added. If part of a bed gets 4+ hours of sun or is only damp, mark it in Site mode and plant the style again to use more kinds.`,
      b.id,
    );
  }
  if (aspects.length)
    I(
      'I_SWEEPS',
      `mean drift aspect ${f1(aspects.reduce((a, b) => a + b, 0) / aspects.length)}, mean shared edge ${Math.round((100 * shares.reduce((a, b) => a + b, 0)) / shares.length)}%`,
    );
  // near a salted road: say which plants have low or unchecked salt tolerance
  if (p.site.defaults.roadSalt) {
    const low: string[] = [];
    const unknown: string[] = [];
    for (const id of [...used].sort()) {
      const s = speciesOf(ctx, id);
      if (s.salt === 'low') low.push(s.commonName);
      else if (s.salt === null || s.salt === undefined) unknown.push(s.commonName);
    }
    for (const n of low)
      W(
        'W_SALT_LOW',
        `${n} is listed as having low salt tolerance; keep it back from the salted edge or swap it`,
      );
    if (unknown.length)
      I('I_SALT_UNKNOWN', `Salt tolerance not checked yet: ${unknown.join(', ')}`);
  }
  // starter plans: say when the list has too few plants that fit, and flag tall plants
  if (p.starter) {
    const st = ctx.starters?.[p.starter.id];
    if (st) {
      const cap = p.starter.maxHeight;
      for (const bedId of p.starter.beds) {
        const bed = p.planting.beds.find((b) => b.id === bedId);
        if (!bed) continue;
        const fits = starterFits(p, ctx, st, bedId, cap);
        if (fits.length < STARTER_MIN_KINDS)
          W(
            'W_STARTER_FEW',
            `${st.name}: only ${fits.length} Michigan native${fits.length === 1 ? '' : 's'} in the plant list suit ${bed.label ?? bedId} (light, water and soil${cap !== undefined ? `, under ${f2(cap)} m` : ''}${st.salt ? ', not known to dislike salt' : ''}${st.avoidToxic ? ', not flagged toxic' : ''}). The plan uses only those; more species are being added to the list.`,
            bedId,
          );
        if (cap !== undefined) {
          const shape = shapeOf(bed.polygon);
          const items = [
            ...p.planting.drifts.map((d) => ({
              id: d.id,
              sid: d.speciesId,
              at: pointOnSurface(shapeOf(d.polygon)),
            })),
            ...p.planting.plants.map((x) => ({ id: x.id, sid: x.speciesId, at: x.at })),
            ...p.planting.woody.map((x) => ({ id: x.id, sid: x.speciesId, at: x.at })),
            ...p.planting.scatter.flatMap((x) =>
              x.points.length ? [{ id: x.id, sid: x.speciesId, at: x.points[0]! }] : [],
            ),
          ];
          for (const it of items) {
            const s = speciesOf(ctx, it.sid);
            if (s.maxHeight > cap + 1e-6 && contains(shape, it.at))
              W(
                'W_STARTER_TALL',
                `${s.commonName} (${f2(s.maxHeight)} m in flower) is taller than the ${f2(cap)} m limit for ${bed.label ?? bedId}`,
                it.id,
              );
          }
        }
      }
    }
  }
  return { ok: !issues.some((i) => i.severity === 'error'), issues, totals: t };
}
