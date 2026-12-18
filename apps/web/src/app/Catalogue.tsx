export const folio = (n: number) => String(n).padStart(2, '0');
export function Seal() {
  return (
    <span class="seal" aria-hidden="true">
      FS
      <br />
      TG
    </span>
  );
}
export function Label({
  title,
  number,
  count,
}: {
  title: string;
  number?: number;
  count?: number;
}) {
  return (
    <span class="packet-label">
      {number !== undefined && <span aria-hidden="true">No. {folio(number)} · </span>}
      {title}
      {count !== undefined && <span class="folio"> / {folio(count)}</span>}
    </span>
  );
}

/** Cut-paper shapes: paired bergamot leaves, recurved milkweed petals, drooping cone rays and split grass racemes. */
export function Meadow() {
  return (
    <div class="meadow" aria-hidden="true">
      <svg viewBox="0 0 320 185">
        <defs>
          <path id="blade" d="M0 0 Q-22 -75 -54 -95 Q-16 -81 0 0" />
          <g id="grass">
            <path
              d="M0 0Q2 -75 -22 -155m14 58 -23 -33m29 64 13 -43"
              fill="none"
              stroke="var(--terra)"
              stroke-width="2"
            />
            {['-22 -155', '-31 -130', '11 -109'].map((at) => (
              <path
                transform={`translate(${at})`}
                fill="var(--paper-2)"
                d="M0 7l-9 -18 7 5 -2 -13 6 16 3 -6z"
              />
            ))}
          </g>
          <g id="cone">
            <path
              d="M0 0L-6 136M-3 77Q20 41 39 42Q28 66 -3 77M-4 94Q-36 88 -44 55Q-17 60 -4 94"
              stroke="var(--sage-ink)"
              stroke-width="4"
              fill="var(--sage-ink)"
            />
            {[-65, -48, -31, -15, 0, 16, 32, 49, 66].map((a) => (
              <path
                transform={`rotate(${a})`}
                d="M0 -4 Q-12 11 -4 39 L0 37 4 41Q10 18 0 -4"
                fill="var(--pink)"
                stroke="var(--terra)"
              />
            ))}
            <path d="M-21 3 Q-17 -21 0 -22 Q18 -20 21 3 Q0 10 -21 3" fill="var(--ink)" />
            {[-12, -6, 0, 6, 12].map((x) => (
              <path
                transform={`translate(${x} ${Math.abs(x) / 2})`}
                d="M0 -16v5m3 2v3"
                stroke="var(--accent)"
                stroke-width="2"
              />
            ))}
          </g>
          <g id="umbel">
            {[-22, -11, 0, 11, 22].map((x) => (
              <g transform={`translate(${x} ${(x * x) / 55})`}>
                <path d="M0 0l-7 -6 2 8 -4 4 8 1 6 4 -1 -6 6 -3 -6 -2 2 -7z" fill="var(--terra)" />
                <circle r="4" fill="var(--accent)" />
              </g>
            ))}
          </g>
        </defs>
        <path fill="var(--blue)" d="M1 184V151a159 150 0 0 1 318 0v33z" />
        <circle cx="198" cy="51" r="30" fill="var(--accent-soft)" />
        <path fill="var(--sage)" d="M4 125 Q95 86 193 118L311 108L319 184H1Z" />
        <use href="#grass" transform="translate(127 185) scale(.96)" />
        <use href="#grass" transform="translate(215 185) rotate(19) scale(.87)" />
        <use href="#cone" transform="translate(156 52) rotate(6)" />
        <use href="#cone" transform="translate(265 106) rotate(-12) scale(.76)" />
        <path
          fill="var(--sage-ink)"
          stroke="var(--sage-ink)"
          stroke-width="3"
          d="M83 185L72 87M77 134Q51 139 34 111Q65 112 77 134Q85 109 115 108Q106 134 77 134M80 160Q57 160 43 141Q70 139 80 160Q94 136 118 136Q103 160 80 160"
        />
        <g transform="translate(72 92)">
          <path fill="var(--ink-2)" d="M-32 -4L-13 0Q0 -30 14 0L31 -6Q0 18 -32 -4" />
          {[-80, -66, -53, -42, -33, -20, -8, 4, 16, 29, 42, 55, 68, 78].map((a) => (
            <path
              transform={`rotate(${a})`}
              d="M0 -7L-5 -29l-4 -5 8 2 4 10 3 -7 -2 16z"
              fill="var(--pink-soft)"
              stroke="var(--terra)"
            />
          ))}
        </g>
        <path
          d="M193 185L196 103M195 135L171 115M195 144L225 124M195 159Q225 129 244 141Q215 157 195 159L151 133Q172 133 195 159"
          fill="var(--sage-ink)"
          stroke="var(--sage-ink)"
          stroke-width="3"
        />
        <use href="#umbel" x="197" y="99" />
        <use href="#umbel" x="169" y="112" />
        <use href="#umbel" x="224" y="118" />
        {[35, 116, 138, 239, 288].map((x) => (
          <g transform={`translate(${x} 188) scale(.72)`} fill="var(--sage-ink)">
            <use href="#blade" />
            <use href="#blade" transform="scale(-1 .8)" />
            <use href="#blade" transform="rotate(22)" />
          </g>
        ))}
      </svg>
      <span>Free</span>
    </div>
  );
}
