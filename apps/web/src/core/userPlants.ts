/**
 * "Add a plant": plants a gardener adds for their own garden. They are stored in the
 * project (so they travel with export/import), shown with the badge "Your entry · not
 * reviewed", never labelled Michigan native, never pass native filters, and their safety
 * (toxic / edible) is "Not checked". Checks still run on their light, water and soil.
 */
import {
  check,
  UserPlant as UserPlantSchema,
  type LightLevel,
  type Moisture,
  type SoilTexture,
  type Species,
  type UserPlant,
} from '@fstg/schemas';
import { USER_PLANT_LABEL } from '@fstg/engine';
import { normName } from './names';

export { USER_PLANT_LABEL };
export const USER_SRC = 'user';
export const isUserId = (id: string) => id.startsWith('user:');
export const isUserSpecies = (s: Pick<Species, 'id'>) => isUserId(s.id);

/** The kinds offered in the form (plain words), in the order shown. */
export const USER_KINDS: { id: UserPlant['kind']; label: string }[] = [
  { id: 'flower', label: 'Flower' },
  { id: 'grass', label: 'Grass' },
  { id: 'sedge', label: 'Sedge' },
  { id: 'fern', label: 'Fern' },
  { id: 'groundcover', label: 'Groundcover' },
  { id: 'bulb', label: 'Bulb' },
  { id: 'vine', label: 'Vine' },
  { id: 'shrub', label: 'Shrub' },
  { id: 'tree', label: 'Tree' },
];

/** "user:" + slug of the name, made unique against the ids already taken. */
export function userPlantId(name: string, taken: ReadonlySet<string>): string {
  const slug =
    normName(name)
      .replace(/ /g, '-')
      .replace(/[^a-z0-9-]/g, '')
      .slice(0, 50)
      .replace(/-+$/, '') || 'plant';
  let id = `user:${slug}`;
  for (let i = 2; taken.has(id); i++) id = `user:${slug}-${i}`;
  return id;
}

/** What the form holds while someone types (all optional until saved). */
export interface UserPlantDraft {
  commonName: string;
  scientificName?: string;
  kind?: UserPlant['kind'];
  /** Metres. */
  height?: number;
  spread?: number;
  light: LightLevel[];
  water: Moisture[];
  soil: SoilTexture[];
  bloomMonths: number[];
  bloomColour?: string;
  notes?: string;
  photo?: string;
}

export const emptyDraft = (name = ''): UserPlantDraft => ({
  commonName: name,
  light: [],
  water: [],
  soil: [],
  bloomMonths: [],
});

/**
 * Check a draft and turn it into a stored plant. Errors are plain sentences keyed by field.
 * Nothing here can mark a plant native or safe: the stored shape has no such fields.
 */
export function validateUserPlant(
  d: UserPlantDraft,
  id: string,
): { ok: true; plant: UserPlant } | { ok: false; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const name = d.commonName.trim().replace(/\s+/g, ' ');
  if (!name) errors.commonName = 'Give it a name.';
  else if (name.length > 80) errors.commonName = 'Keep the name under 80 characters.';
  if (!d.kind) errors.kind = 'Pick what kind of plant it is.';
  if (!(d.height !== undefined && d.height > 0)) errors.height = 'Enter its height.';
  else if (d.height > 60) errors.height = 'That’s taller than any tree here.';
  if (!(d.spread !== undefined && d.spread > 0)) errors.spread = 'Enter how wide it gets.';
  else if (d.spread > 40) errors.spread = 'That’s wider than any plant here.';
  if (!d.light.length) errors.light = 'Pick at least one light level.';
  if (!d.water.length) errors.water = 'Pick at least one water level.';
  if (Object.keys(errors).length) return { ok: false, errors };
  const plant: UserPlant = {
    id,
    commonName: name,
    ...(d.scientificName?.trim() ? { scientificName: d.scientificName.trim().slice(0, 120) } : {}),
    kind: d.kind!,
    height: Math.round(d.height! * 1000) / 1000,
    spread: Math.round(d.spread! * 1000) / 1000,
    light: [...new Set(d.light)],
    water: [...new Set(d.water)],
    soil: [...new Set(d.soil)],
    bloomMonths: [...new Set(d.bloomMonths)].sort((a, b) => a - b),
    bloomColour: /^#[0-9a-f]{6}$/i.test(d.bloomColour ?? '') ? d.bloomColour! : '#8a9a5b',
    ...(d.notes?.trim() ? { notes: d.notes.trim().slice(0, 1000) } : {}),
    ...(d.photo ? { photo: d.photo } : {}),
  };
  const e = check(UserPlantSchema, plant);
  if (e.length) return { ok: false, errors: { form: `${e[0]!.path} ${e[0]!.message}` } };
  return { ok: true, plant };
}

/** A stored plant back into the form. */
export function draftOf(u: UserPlant): UserPlantDraft {
  return {
    commonName: u.commonName,
    ...(u.scientificName ? { scientificName: u.scientificName } : {}),
    kind: u.kind,
    height: u.height,
    spread: u.spread,
    light: [...u.light],
    water: [...u.water],
    soil: [...u.soil],
    bloomMonths: [...u.bloomMonths],
    bloomColour: u.bloomColour,
    ...(u.notes ? { notes: u.notes } : {}),
    ...(u.photo ? { photo: u.photo } : {}),
  };
}

const unitOf = (k: UserPlant['kind']): Species['form']['unit'] =>
  k === 'tree' ? 'tree' : k === 'shrub' || k === 'berry' ? 'shrub' : k === 'bulb' ? 'bulb' : 'plug';

/**
 * The full species record the app shows for a gardener's plant. Every trait group's source is
 * "user" (typed by the gardener); safety is null (not checked); nativity is never native.
 */
export function userPlantToSpecies(u: UserPlant): Species {
  const unit = unitOf(u.kind);
  const herb = unit === 'plug' || unit === 'bulb';
  const spacing = herb ? Math.max(0.15, u.spread * 0.9) : Math.max(0.05, u.spread);
  const cost = { plug: [4, 9], bulb: [1, 2], shrub: [25, 60], tree: [60, 200] }[unit];
  const minSun = u.light.includes('shade') ? 0 : u.light.includes('part') ? 3 : 6;
  return {
    schema: 'fstg.species',
    version: 1,
    id: u.id,
    scientificName: u.scientificName ?? '',
    commonName: u.commonName,
    synonyms: [],
    ids: {},
    nativity: {
      status: 'uncertain',
      regionNative: false,
      label: USER_PLANT_LABEL,
      evidence: [],
    },
    form: {
      kind: u.kind,
      role: 'your plant',
      unit,
      evergreen: false,
      src: USER_SRC,
    },
    size: {
      height: u.height,
      spread: u.spread,
      maxHeight: u.height,
      heightYr3: u.height,
      spreadYr3: u.spread,
      spacing,
      src: USER_SRC,
      yr3Src: USER_SRC,
      yr3Note: 'Your numbers: shown at full size.',
    },
    light: { levels: [...u.light], minSunHours: minSun, src: USER_SRC },
    water: { levels: [...u.water], drought: 'medium', flood: 'medium', src: USER_SRC },
    soil: {
      textures: u.soil.length ? [...u.soil] : ['sand', 'loam', 'clay'],
      drainage: ['well', 'moderate', 'poor'],
      ph: null,
      salt: null,
      src: u.soil.length ? USER_SRC : 'estimate',
    },
    bloom: { months: [...u.bloomMonths], colour: u.bloomColour, src: USER_SRC },
    appearance: { winterColour: '#8a7b62', src: 'estimate' },
    wildlife: { pollinators: 'low', birds: 'low', hostPlant: false, src: 'estimate' },
    deer: { resistance: 'medium', src: 'estimate' },
    spreadHabit: { aggressiveness: 'low', mode: 'clump', src: 'estimate' },
    edible: { edible: null, src: 'estimate' },
    toxic: { toxic: null, src: 'estimate' },
    cost: { low: cost[0]!, high: cost[1]!, currency: 'USD', per: unit, src: 'estimate' },
    estimated: [],
    render: { proxy: true, proxyNote: 'a stand-in shape for your plant', summerColour: '#6f8f4e' },
    seasons: [],
    review: 'unreviewed',
  } as Species;
}
