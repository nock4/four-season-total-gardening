/**
 * The app's one icon set: monochrome line icons drawn with currentColor. `Icon` is the
 * 16px set (Layers rows, the action bar, the zoom rail, menus); `ToolIcon` is the 20px set
 * of the bottom toolbar. Both use the same stroke style so every control reads alike.
 */
const PATHS = {
  eye: (
    <>
      <path d="M1.5 8s2.4-4.5 6.5-4.5S14.5 8 14.5 8 12.1 12.5 8 12.5 1.5 8 1.5 8z" />
      <circle cx="8" cy="8" r="2" />
    </>
  ),
  eyeOff: (
    <>
      <path d="M2.5 5.6C1.9 6.6 1.5 8 1.5 8s2.4 4.5 6.5 4.5c1 0 1.9-.3 2.7-.7M6 3.8c.6-.2 1.3-.3 2-.3 4.1 0 6.5 4.5 6.5 4.5s-.5 1-1.4 2" />
      <path d="M2 2l12 12" />
    </>
  ),
  lock: (
    <>
      <rect x="3.5" y="7" width="9" height="6.5" rx="1.2" />
      <path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" />
    </>
  ),
  unlock: (
    <>
      <rect x="3.5" y="7" width="9" height="6.5" rx="1.2" />
      <path d="M5.5 7V5a2.5 2.5 0 0 1 4.8-1" />
    </>
  ),
  trash: <path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 9h5.8l.6-9M6.8 7v4.5M9.2 7v4.5" />,
  dup: (
    <>
      <rect x="5.5" y="5.5" width="8" height="8" rx="1.2" />
      <path d="M10.5 3.5v-1h-8v8h1" />
    </>
  ),
  up: <path d="M8 13V3.5M4 7.5l4-4 4 4" />,
  down: <path d="M8 3v9.5M4 8.5l4 4 4-4" />,
  pencil: <path d="M10.5 2.5l3 3-8 8H2.5v-3z" />,
  swap: <path d="M2.5 5.5h10l-2.5-2.5M13.5 10.5h-10l2.5 2.5" />,
  more: (
    <g fill="currentColor" stroke="none">
      <circle cx="3.5" cy="8" r="1.3" />
      <circle cx="8" cy="8" r="1.3" />
      <circle cx="12.5" cy="8" r="1.3" />
    </g>
  ),
  fit: <path d="M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10" />,
  target: (
    <>
      <circle cx="8" cy="8" r="4.5" />
      <path d="M8 1.5v3M8 11.5v3M1.5 8h3M11.5 8h3" />
    </>
  ),
  grid: <path d="M5.5 2v12M10.5 2v12M2 5.5h12M2 10.5h12" />,
  zones: (
    <>
      <circle cx="8" cy="8" r="5.5" />
      <path d="M8 2.5v11a5.5 5.5 0 0 0 0-11z" fill="currentColor" stroke="none" />
    </>
  ),
  numbers: (
    <>
      <circle cx="8" cy="8" r="5.5" />
      <path d="M7 6l1.5-1v6" />
    </>
  ),
  minimap: (
    <>
      <rect x="2" y="3" width="12" height="10" rx="1.2" />
      <rect x="7.5" y="7.5" width="4.5" height="3.5" rx=".6" />
    </>
  ),
  pins: (
    <>
      <path d="M8 14s4.5-4.2 4.5-7.5a4.5 4.5 0 0 0-9 0C3.5 9.8 8 14 8 14z" />
      <path d="M8 4.5v2.8M8 9v.2" />
    </>
  ),
  search: (
    <>
      <circle cx="7" cy="7" r="4.5" />
      <path d="M10.5 10.5l3.5 3.5" />
    </>
  ),
  keyboard: (
    <>
      <rect x="1.5" y="4" width="13" height="8.5" rx="1.4" />
      <path d="M4 7h.5M6.5 7H7M9 7h.5M11.5 7h.5M5 10h6" />
    </>
  ),
  bed: (
    <path d="M2.5 9c0-3.5 2.6-6 5.9-6 2.9 0 4.6 1.8 4.6 4.2 0 3.2-2.1 5.6-5.3 5.6-3.2 0-5.2-1.3-5.2-3.8z" />
  ),
  drift: <path d="M2 6c2-2 4 2 6 0s4 2 6 0M2 10.5c2-2 4 2 6 0s4 2 6 0" />,
  matrix: (
    <g fill="currentColor" stroke="none">
      {[4, 8, 12].flatMap((x) =>
        [4, 8, 12].map((y) => <circle key={`${x}-${y}`} cx={x} cy={y} r={1.15} />),
      )}
    </g>
  ),
  scatter: (
    <g fill="currentColor" stroke="none">
      <circle cx="4" cy="5" r="1.3" />
      <circle cx="10.5" cy="3.8" r="1.3" />
      <circle cx="7.6" cy="8.5" r="1.3" />
      <circle cx="12.5" cy="10" r="1.3" />
      <circle cx="4.5" cy="12.2" r="1.3" />
    </g>
  ),
  plant: (
    <>
      <circle cx="8" cy="8" r="4.8" />
      <circle cx="8" cy="8" r="1.4" fill="currentColor" stroke="none" />
    </>
  ),
  woody: (
    <path d="M8 14.5V9.5M5 9.5c-2 0-3-1.5-3-3.2C2 4.4 3.6 3 5.2 3.2 5.8 2 6.8 1.5 8 1.5s2.3.6 2.8 1.7C12.4 3 14 4.4 14 6.3c0 1.7-1 3.2-3 3.2z" />
  ),
} satisfies Record<string, preact.JSX.Element>;

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 16 }: { name: IconName; size?: number }) {
  return (
    <svg
      class="icon"
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      stroke-width="1.4"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      {PATHS[name]}
    </svg>
  );
}

/** The bottom toolbar's icons (20px), one per tool plus the Site and Ask buttons. */
const TOOL_PATHS: Record<string, preact.JSX.Element> = {
  select: <path d="M5 3l10.5 6.2-4.6 1.3-2.2 4.6z" fill="currentColor" stroke-linejoin="round" />,
  hand: (
    <path d="M7 10.5V5a1.25 1.25 0 0 1 2.5 0v4.5M9.5 9V3.8a1.25 1.25 0 0 1 2.5 0V9M12 9V5a1.25 1.25 0 0 1 2.5 0v5M14.5 10V7.6a1.25 1.25 0 0 1 2.5 0v4c0 3.4-2.4 5.6-5.6 5.6-2.3 0-3.6-1-4.8-2.9l-2.4-3.6a1.25 1.25 0 0 1 2.1-1.4L7 12" />
  ),
  bed: (
    <path d="M3.5 11.5c0-4.2 3.2-7.5 7.3-7.5 3.6 0 5.7 2.2 5.7 5.2 0 3.9-2.6 6.8-6.6 6.8-3.9 0-6.4-1.5-6.4-4.5z" />
  ),
  drift: (
    <path d="M2.5 7.5c2.6-2.6 4.9 2.6 7.5 0s4.9 2.6 7.5 0M2.5 12.5c2.6-2.6 4.9 2.6 7.5 0s4.9 2.6 7.5 0" />
  ),
  matrix: (
    <g fill="currentColor" stroke="none">
      {[5, 10, 15].flatMap((x) =>
        [5, 10, 15].map((y) => <circle key={`${x}-${y}`} cx={x} cy={y} r={1.5} />),
      )}
    </g>
  ),
  scatter: (
    <g fill="currentColor" stroke="none">
      <circle cx="5" cy="6" r="1.6" />
      <circle cx="13" cy="4.5" r="1.6" />
      <circle cx="9.5" cy="10.5" r="1.6" />
      <circle cx="15.5" cy="12" r="1.6" />
      <circle cx="5.5" cy="15" r="1.6" />
    </g>
  ),
  plant: (
    <>
      <circle cx="10" cy="10" r="6" />
      <circle cx="10" cy="10" r="1.8" fill="currentColor" stroke="none" />
    </>
  ),
  object: <path d="M3 8.5h14M4.5 5.5h11M5.5 8.5v6M14.5 8.5v6M3 12h14" />,
  site: <path d="M3 10l7-6 7 6M5.2 8.4V16h9.6V8.4M8.5 16v-4h3v4" />,
  ask: (
    <path
      d="M10 2.8l1.7 4.6 4.6 1.7-4.6 1.7L10 15.4l-1.7-4.6-4.6-1.7 4.6-1.7zM16 13.5l.6 1.6 1.6.6-1.6.6-.6 1.6-.6-1.6-1.6-.6 1.6-.6z"
      stroke-linejoin="round"
    />
  ),
};

export function ToolIcon({ name }: { name: string }) {
  return (
    <svg
      class="ticon"
      width="20"
      height="20"
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      stroke-width="1.7"
      stroke-linecap="round"
      aria-hidden="true"
    >
      {TOOL_PATHS[name]}
    </svg>
  );
}
