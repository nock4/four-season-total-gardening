/**
 * Care calendar for a planted garden in southeast Michigan, built from the plants in the
 * plan and only the traits the region pack has: water need, plant kind, bloom months,
 * spread habit and winter look. Where a trait is missing it says "check this plant" rather
 * than guess. Timing is plain Michigan garden practice (last frost mid to late May, first
 * hard frost in October, cut back once days stay around 50°F).
 */
import type { Project, Species } from '@fstg/schemas';

export const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

export type Season = 'spring' | 'summer' | 'fall' | 'winter';
export const SEASONS: { id: Season; name: string; months: number[] }[] = [
  { id: 'spring', name: 'Spring', months: [3, 4, 5] },
  { id: 'summer', name: 'Summer', months: [6, 7, 8] },
  { id: 'fall', name: 'Fall', months: [9, 10, 11] },
  { id: 'winter', name: 'Winter', months: [12, 1, 2] },
];

export type TaskKind =
  'water' | 'cutback' | 'leaves' | 'weed' | 'mulch' | 'divide' | 'prune' | 'check' | 'rest';

export interface CareTask {
  kind: TaskKind;
  /** Short line, e.g. "Water new plants". */
  title: string;
  /** One or two plain sentences. */
  detail: string;
  /** Plant names the task is about (empty = the whole garden). */
  plants: string[];
  /** Only in the first one or two growing seasons after planting. */
  years?: '1' | '1-2' | '2';
}

export interface MonthCare {
  month: number;
  name: string;
  tasks: CareTask[];
  /** Common names in bloom this month (the pack's bloom months, not shifted). */
  blooming: string[];
  /** Of those, the ones whose bloom starts this month ("starts blooming", not "in bloom"). */
  starting: string[];
}

export interface CarePlan {
  months: MonthCare[];
  /** Plants whose bloom time isn't in the pack yet. */
  bloomUnknown: string[];
  /** Plants whose water need is still an estimate. */
  waterEstimate: string[];
  plantCount: number;
}

export type WaterNeed = 'dry' | 'medium' | 'wet';

/** Water need from the pack's moisture levels (dry-only, wet-only, or in between). */
export function waterNeed(s: Pick<Species, 'water'>): WaterNeed {
  const l = s.water.levels;
  if (l.includes('wet') && !l.includes('dry') && !l.includes('medium')) return 'wet';
  if (l.includes('dry') && !l.includes('wet')) return 'dry';
  if (l.includes('wet') && !l.includes('dry')) return 'wet';
  return 'medium';
}

const HERBACEOUS = new Set(['grass', 'sedge', 'flower', 'fern', 'groundcover']);
const isWoody = (s: Species) => s.form.unit === 'shrub' || s.form.unit === 'tree';

/** The distinct plants in the plan, in a stable order. */
export function plantsInPlan(p: Project, species: Map<string, Species>): Species[] {
  const ids = new Set<string>();
  const pl = p.planting;
  for (const x of [...pl.drifts, ...pl.matrix, ...pl.scatter, ...pl.plants, ...pl.woody])
    ids.add(x.speciesId);
  return [...ids]
    .map((id) => species.get(id))
    .filter((s): s is Species => !!s)
    .sort((a, b) => a.commonName.localeCompare(b.commonName));
}

const names = (xs: Species[]) => xs.map((s) => s.commonName);
const list = (xs: string[]) =>
  xs.length <= 2 ? xs.join(' and ') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`;

/** Month-by-month care for these plants (12 months, January first). */
export function carePlan(plants: Species[], opts: { roadSalt?: boolean } = {}): CarePlan {
  const by = (f: (s: Species) => boolean) => plants.filter(f);
  const wet = by((s) => waterNeed(s) === 'wet');
  const dry = by((s) => waterNeed(s) === 'dry');
  const herb = by((s) => HERBACEOUS.has(s.form.kind));
  const grasses = herb.filter((s) => s.form.kind === 'grass' || s.form.kind === 'sedge');
  const ferns = herb.filter((s) => s.form.kind === 'fern');
  const flowers = herb.filter((s) => s.form.kind === 'flower' || s.form.kind === 'groundcover');
  const bulbs = by((s) => s.form.kind === 'bulb');
  const woody = by(isWoody);
  const standing = by((s) =>
    s.seasons.some((x) => x.look === 'dormant-standing' || x.look === 'seedheads'),
  );
  const spreaders = by(
    (s) => s.spreadHabit.aggressiveness === 'high' && s.spreadHabit.mode !== 'self-seed',
  );
  const seeders = by(
    (s) =>
      s.spreadHabit.mode === 'self-seed' &&
      (s.spreadHabit.aggressiveness === 'high' || s.spreadHabit.aggressiveness === 'medium'),
  );
  const bloomUnknown = names(by((s) => !s.bloom.months.length && s.form.kind !== 'fern'));
  const waterEstimate = names(
    by((s) => s.water.src === 'estimate' || s.estimated.includes('water.levels')),
  );

  const months: MonthCare[] = MONTHS.map((name, i) => ({
    month: i + 1,
    name,
    tasks: [],
    blooming: names(by((s) => s.bloom.months.includes(i + 1))),
    starting: names(by((s) => firstBloomMonth(s) === i + 1)),
  }));
  const add = (m: number, t: CareTask) => months[m - 1]!.tasks.push(t);
  if (!plants.length) return { months, bloomUnknown, waterEstimate, plantCount: 0 };

  // ---- water: the first two growing seasons ----
  const wetNote = wet.length
    ? ` Wet-soil plants (${list(names(wet))}) want 1–2 in a week and shouldn't dry out.`
    : '';
  const dryNote = dry.length
    ? ` Dry-soil plants (${list(names(dry))}) only need water when the top 2 in of soil is dry.`
    : '';
  add(5, {
    kind: 'water',
    years: '1',
    title: 'Water new plants',
    detail:
      'After planting, water every 2–3 days for two weeks, then about 1 in a week when it doesn’t rain.' +
      wetNote,
    plants: [],
  });
  for (const m of [6, 7, 8])
    add(m, {
      kind: 'water',
      years: '1',
      title: 'Water about 1 in a week',
      detail:
        'Water deeply when a week passes without about 1 in of rain (a can under the sprinkler shows how much).' +
        wetNote +
        dryNote,
      plants: [],
    });
  for (const m of [7, 8])
    add(m, {
      kind: 'water',
      years: '2',
      title: 'Water in dry spells',
      detail:
        'Second summer: water deeply only after two weeks without rain.' +
        (dry.length ? ` ${list(names(dry))} can usually go without.` : ''),
      plants: [],
    });
  add(9, {
    kind: 'water',
    years: '1',
    title: 'Water if it’s dry',
    detail: 'Water every 1–2 weeks when it doesn’t rain, until the leaves turn.',
    plants: [],
  });
  if (woody.length)
    add(10, {
      kind: 'water',
      years: '1-2',
      title: 'One deep soak before the ground freezes',
      detail: `Give shrubs and trees planted in the last two years a slow, deep soak before the ground freezes.`,
      plants: names(woody),
    });

  // ---- spring cut-back ----
  // Only where cutting means something: tall perennials get stubble, grasses go short.
  // Anything blooming in April, groundcovers, evergreens and low sedges are only tidied.
  const cut = cutBackGroups([...flowers, ...grasses]);
  if (cut.stems.length)
    add(4, {
      kind: 'cutback',
      title: 'Cut back last year’s stems',
      detail:
        'Wait until days stay around 50°F for a week (insects are still sleeping in the stems before that), then cut stems to 8–12 in and leave the stubble: bees nest in it. Drop the cuttings in the bed.',
      plants: names(cut.stems),
    });
  if (cut.grasses.length)
    add(4, {
      kind: 'cutback',
      title: 'Cut grasses to 4–6 in',
      detail:
        'Early in spring, before new green shows, cut last year’s grass and tall sedge clumps to 4–6 in.',
      plants: names(cut.grasses),
    });
  if (cut.tidy.length)
    add(4, {
      kind: 'cutback',
      title: 'Tidy only: remove dead leaves',
      detail:
        'Don’t cut these down: they are low, leafy or about to bloom. Pull off brown leaves by hand, and comb dead blades out of sedges with your fingers.',
      plants: names(cut.tidy),
    });
  if (ferns.length)
    add(4, {
      kind: 'cutback',
      title: 'Clear old fern fronds',
      detail: 'Cut last year’s flattened fronds once the new fiddleheads show.',
      plants: names(ferns),
    });
  if (bulbs.length)
    add(6, {
      kind: 'cutback',
      title: 'Leave bulb leaves until they yellow',
      detail: 'The leaves feed next year’s flowers; cut them only once they’ve turned yellow.',
      plants: names(bulbs),
    });

  // ---- shrubs and trees: no pruning facts in the pack, so only the safe part ----
  if (woody.length)
    add(3, {
      kind: 'prune',
      title: 'Shrubs and trees: dead or broken wood only',
      detail: `Cut out dead, broken or rubbing branches. Before any other pruning, ${
        woody.length > 1 ? 'look up each one' : 'look this one up'
      }: some bloom on last year’s wood, so the wrong month cuts off the flowers.`,
      plants: names(woody),
    });

  // ---- weeding ----
  for (const m of [4, 5, 6])
    add(m, {
      kind: 'weed',
      title: 'Weed every 2 weeks',
      detail:
        'Pull weeds while small, after rain when the roots come out easily. Most work is in the first two years, until the plants close over.',
      plants: [],
    });
  for (const m of [7, 8, 9])
    add(m, {
      kind: 'weed',
      title: 'Weed once this month',
      detail: 'Pull weeds before they set seed.',
      plants: [],
    });

  // ---- mulch ----
  add(5, {
    kind: 'mulch',
    title: 'Top up the mulch',
    detail:
      'Where bare soil shows, top up shredded leaves or wood mulch to about 2 in, kept an inch off the stems. Skip it where plants have closed over.',
    plants: [],
  });

  // ---- spreaders ----
  if (spreaders.length)
    add(5, {
      kind: 'divide',
      title: 'Thin plants that spread',
      detail:
        'Dig out runners and shoots that have gone past their spot, or divide the clump and share it.',
      plants: names(spreaders),
    });
  if (seeders.length)
    add(9, {
      kind: 'divide',
      title: 'Seedlings next year?',
      detail:
        'These sow themselves. Leave the seed heads for birds, and pull the extra seedlings in spring.',
      plants: names(seeders),
    });

  // ---- fall and winter ----
  add(10, {
    kind: 'leaves',
    title: 'Leave the leaves',
    detail:
      'Rake fallen leaves into the beds instead of bagging them: they feed the soil and shelter overwintering insects. Keep them off the lawn and walks only.',
    plants: [],
  });
  add(11, {
    kind: 'leaves',
    title: 'Leave stems standing for winter',
    detail:
      'Don’t cut the garden down in fall: birds eat the seeds and insects sleep in the stems.',
    plants: names(standing),
  });
  add(1, {
    kind: 'rest',
    title: 'Nothing to do in the beds',
    detail:
      'Enjoy the seed heads and the birds.' +
      (opts.roadSalt ? ' Keep salty plowed snow off the beds where you can.' : ''),
    plants: [],
  });
  add(2, {
    kind: 'rest',
    title: 'Plan and order',
    detail: 'Order plants for spring planting and check any gaps from last year.',
    plants: [],
  });
  add(12, {
    kind: 'rest',
    title: 'Rest',
    detail: 'Leave the garden standing.' + (opts.roadSalt ? ' Keep salty snow off the beds.' : ''),
    plants: [],
  });

  // ---- what the pack doesn't know yet ----
  if (bloomUnknown.length || waterEstimate.length)
    add(3, {
      kind: 'check',
      title: 'Check these plants',
      detail: [
        bloomUnknown.length ? `Bloom time isn’t in our data yet for ${list(bloomUnknown)}.` : '',
        waterEstimate.length ? `Water needs are estimates for ${list(waterEstimate)}.` : '',
      ]
        .filter(Boolean)
        .join(' '),
      plants: [...new Set([...bloomUnknown, ...waterEstimate])],
    });

  // weeding repeated word for word from last month only says so
  for (let i = 1; i < 12; i++)
    for (const t of months[i]!.tasks)
      if (
        t.kind === 'weed' &&
        months[i - 1]!.tasks.some((x) => x.kind === 'weed' && x.title === t.title)
      )
        t.detail = 'Same as last month.';

  return { months, bloomUnknown, waterEstimate, plantCount: plants.length };
}

/** "Starts blooming this month: A. In bloom: B, C." or '' when nothing flowers. */
export function bloomLine(m: Pick<MonthCare, 'blooming' | 'starting'>): string {
  const on = m.blooming.filter((n) => !m.starting.includes(n));
  return [
    m.starting.length ? `Starts blooming this month: ${list(m.starting)}.` : '',
    on.length ? `In bloom: ${list(on)}.` : '',
  ]
    .filter(Boolean)
    .join(' ');
}

/** The first month of a plant's bloom (wrapping over the new year), or 0 if unknown. */
export function firstBloomMonth(s: Pick<Species, 'bloom'>): number {
  const m = [...s.bloom.months].sort((a, b) => a - b);
  if (!m.length) return 0;
  return m.find((x) => !m.includes(x === 1 ? 12 : x - 1)) ?? m[0]!;
}

/** About 12 in: perennials this low aren't worth cutting back. */
const LOW = 0.31;

/**
 * Who gets what in the April clean-up: `stems` (tall perennials, cut to 8–12 in stubble),
 * `grasses` (grasses and tall sedges, cut to 4–6 in) and `tidy` (dead leaves only: plants
 * blooming in April, groundcovers, evergreens and anything about 12 in or lower).
 */
export function cutBackGroups(plants: Species[]): {
  stems: Species[];
  grasses: Species[];
  tidy: Species[];
} {
  const out = { stems: [] as Species[], grasses: [] as Species[], tidy: [] as Species[] };
  for (const s of plants) {
    const k = s.form.kind;
    if (k !== 'flower' && k !== 'groundcover' && k !== 'grass' && k !== 'sedge') continue;
    const ground = k === 'groundcover' || /groundcover|carpet/i.test(s.form.role);
    if (s.bloom.months.includes(4) || s.form.evergreen || s.size.height <= LOW || ground)
      out.tidy.push(s);
    else if (k === 'grass' || k === 'sedge') out.grasses.push(s);
    else out.stems.push(s);
  }
  return out;
}

/** The care plan for a project, with its road-salt setting. */
export function careFor(p: Project, species: Map<string, Species>): CarePlan {
  return carePlan(plantsInPlan(p, species), { roadSalt: !!p.site.defaults.roadSalt });
}

/** "Year 1", "Years 1–2", "Year 2" or nothing. */
export function yearsLabel(t: CareTask): string {
  return t.years === '1'
    ? 'Year 1'
    : t.years === '1-2'
      ? 'Years 1–2'
      : t.years === '2'
        ? 'Year 2'
        : '';
}
