import type { Species } from '@fstg/schemas';

/**
 * Generic stand-ins used when a species has no TreeGen preset of its own. Every use is
 * reported as a proxy so the UI can label it ("shown as a similar plant").
 */
export const FALLBACK_PRESET: Record<string, string> = {
  grass: 'Little Bluestem',
  sedge: 'Tussock Sedge',
  flower: 'Wild Bergamot',
  fern: 'Christmas Fern',
  groundcover: 'Wild Ginger',
  bulb: 'Nodding Wild Onion',
  berry: 'Red Raspberry',
  shrub: 'Common Ninebark',
  tree: 'Serviceberry',
  vine: 'Wild Bergamot',
};

export interface PresetChoice {
  preset: string;
  proxy: boolean;
  note: string;
}

/** Map a region species to the TreeGen preset that draws it. */
export function presetFor(s: Species): PresetChoice {
  if (s.render.treegenPreset)
    return {
      preset: s.render.treegenPreset,
      proxy: s.render.proxy,
      note: s.render.proxy ? (s.render.proxyNote ?? 'shown as a similar plant') : '',
    };
  const preset = FALLBACK_PRESET[s.form.kind] ?? FALLBACK_PRESET.flower!;
  return { preset, proxy: true, note: `no model yet; shown as ${preset}` };
}
