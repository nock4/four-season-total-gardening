/**
 * Check pins (desktop): each problem in Checks shows as a small pin at the bed or plant it
 * is about. Clicking a pin selects that thing (its details open on the right); the pin's
 * tooltip lists the problems. Pins are view only: they never change the project.
 */
import type { Vec2 } from '@fstg/schemas';
import type { PinCluster } from '../core/pins';
import { setState, useStore } from './store';

export function CheckPins(props: {
  pins: readonly PinCluster[];
  view: { tx: number; ty: number; k: number };
  size: { w: number; h: number };
}) {
  const st = useStore();
  const { k, tx, ty } = props.view;
  const pins = props.pins;
  const toPx = (w: Vec2) => [tx + w[0] * k, ty + w[1] * k] as const;
  return (
    <div class="check-pins" aria-label="Problems on the plan">
      {pins.map((p) => {
        const [x, y] = toPx(p.at);
        if (x < 8 || y < 8 || x > props.size.w - 8 || y > props.size.h - 8) return null;
        const n = p.messages.length;
        const many = p.itemIds.length > 1;
        const what = many
          ? `${p.itemIds.length} items to check: ${p.messages.join(' ')}`
          : n === 1
            ? p.messages[0]!
            : `${n} things to check: ${p.messages.join(' ')}`;
        return (
          <button
            key={p.itemIds.join(' ')}
            class={`check-pin ${p.severity}${many ? ' cluster' : ''}${st.multi.includes(p.itemId) ? ' on' : ''}`}
            data-testid="check-pin"
            data-item={p.itemId}
            data-items={p.itemIds.join(' ')}
            style={{
              transform: `translate3d(${Math.round(x - 11)}px, ${Math.round(y - 24)}px, 0)`,
            }}
            title={what}
            aria-label={
              many
                ? `Select the items with problems: ${what}`
                : `Select the item with a problem: ${what}`
            }
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => setState({ multi: [...p.itemIds], panel: 'details', tool: 'select' })}
          >
            {many ? p.itemIds.length : n > 1 ? n : '!'}
          </button>
        );
      })}
    </div>
  );
}
