/**
 * Desktop: the name of the plant under the pointer, in a small tooltip by the cursor
 * (plant numbers are off on screen by default, so names show on hover instead).
 */
import { useEffect, useState } from 'preact/hooks';
import { locate } from '../core/edit';
import { onPlanHover, type PlanHover } from './planBus';
import { getState, objectTypeById, speciesById } from './store';

const WHAT: Record<string, string> = {
  'planting.drifts': 'drift',
  'planting.matrix': 'ground layer',
  'planting.scatter': 'sprinkled through',
  'planting.plants': 'single plant',
  'planting.woody': 'shrub or tree',
};

/** The tooltip text for an id: plants by name (and layer), beds and things by name. */
export function tipText(id: string): string | null {
  const p = getState().session?.project;
  if (!p) return null;
  const loc = locate(p, id);
  if (!loc || loc.where !== 'planting') return null;
  const it = loc.item as { speciesId?: string; count?: number; label?: string; typeId?: string };
  if (it.speciesId) {
    const name = speciesById.get(it.speciesId)?.commonName ?? it.speciesId;
    const what = WHAT[loc.collection];
    return `${name}${what ? ` · ${what}${it.count ? ` of ${it.count}` : ''}` : ''}`;
  }
  if (loc.collection === 'planting.beds') return it.label ?? 'Bed';
  if (loc.collection === 'objects') return objectTypeById.get(it.typeId ?? '')?.name ?? null;
  return null;
}

export function PlanTip() {
  const [h, setH] = useState<PlanHover>({ id: null, x: 0, y: 0 });
  useEffect(() => onPlanHover(setH), []);
  const text = h.id && !getState().multi.includes(h.id) ? tipText(h.id) : null;
  if (!text) return null;
  return (
    <div
      class="plan-tip"
      role="tooltip"
      data-testid="plan-tip"
      style={{ transform: `translate3d(${h.x + 14}px, ${h.y + 16}px, 0)` }}
    >
      {text}
    </div>
  );
}
