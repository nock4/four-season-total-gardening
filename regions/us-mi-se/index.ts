import type { ObjectType, RegionPack, RegionRule, Species, Style } from '@fstg/schemas';
import manifestJson from './manifest.json';
import speciesJson from './species.json';
import stylesJson from './styles.json';
import rulesJson from './rules.json';
import objectsJson from './objects.json';

export const manifest = manifestJson as unknown as RegionPack;
export const species = speciesJson as unknown as Species[];
export const styles = stylesJson as unknown as Style[];
export const rules = rulesJson as unknown as RegionRule[];
export const objects = objectsJson as unknown as ObjectType[];

export const pack = { manifest, species, styles, rules, objects };
export default pack;
