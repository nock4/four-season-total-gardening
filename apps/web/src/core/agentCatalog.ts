import { manifest, objects, species } from '@fstg/region-us-mi-se';
import { edibleText, safetyNote, toxicityAnswer } from './plants';

const metadata = {
  region: manifest.packId,
  version: manifest.packVersion,
  date: manifest.revised,
  units: 'metres',
};

/** Only the published pack, never a gardener's additions or plan. */
export function publicPlants() {
  return species.map((s) => ({
    id: s.id,
    common: s.commonName,
    latin: s.scientificName,
    form: s.form.kind,
    light: s.light.levels,
    moisture: s.water.levels,
    soil: s.soil.textures,
    height: s.size.height,
    spread: s.size.spread,
    bloomMonths: s.bloom.months,
    flowerColour: s.bloom.colour,
    native: s.nativity.label,
    deer: s.deer.resistance,
    toxicity: toxicityAnswer(s.toxic.toxic) + safetyNote(s.toxic.note),
    edible: edibleText(s.edible.edible) + safetyNote(s.edible.note),
    cautions: s.cautions ?? [],
  }));
}
export function plantFile() {
  return JSON.stringify({ ...metadata, plants: publicPlants() });
}
export function objectFile() {
  return JSON.stringify({
    ...metadata,
    objects: objects.map(({ id, name, footprint, blocksPlanting }) => ({
      id,
      name,
      footprint,
      blocksPlanting,
    })),
  });
}
