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
          <path id="arch" d="M2 184V151a158 149 0 0 1 316 0v33z" />
          <clipPath id="window">
            <use href="#arch" />
          </clipPath>
          <g id="grass">
            <path d="M0 0Q-3 -82 -40 -115Q-6 -68 0 0Q5 -96 29 -110Q10 -107 0 0" fill="#467775" />
            <path
              d="M0 0Q2 -75 -22 -155m14 58 -23 -33m29 64 13 -43"
              fill="none"
              stroke="var(--terra)"
              stroke-width="2"
            />
            {['-22 -155', '-31 -130', '11 -109'].map((at) => (
              <g transform={`translate(${at}) rotate(-17)`} stroke="#faf8ed" fill="none">
                {[-6, -3, 0, 3, 6].map((x) => (
                  <path d={`M0 8Q${x} 1 ${x} ${Math.abs(x) - 18}M0 1l${x * 1.4} -9`} />
                ))}
              </g>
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
            <path
              d="M-24 0L0 20L23 0M-12 0L0 20V0M0 20L11 0"
              stroke="var(--sage-ink)"
              fill="none"
            />
            {[0, 1, 2].map((row) =>
              Array.from({ length: 6 - row }, (_, i) => (
                <g transform={`translate(${(i - (5 - row) / 2) * 9} ${row * 6 - 8 + (i % 2)})`}>
                  <path
                    d="M-6 4L-4 -2L-5 -6L-1 -4L1 -7L3 -4L6 -5L4 0L6 5L1 3L-1 6L-2 3Z"
                    fill={row === 1 ? '#fb8420' : '#eb600d'}
                    stroke="#b94810"
                    stroke-width=".7"
                  />
                  <path d="M-3 -3L0 -1L3 -4L2 1H-2Z" fill="#ffcf54" />
                </g>
              )),
            )}
          </g>
        </defs>
        <g clip-path="url(#window)">
          <use href="#arch" fill="var(--blue)" />
          <circle cx="198" cy="51" r="30" fill="var(--accent-soft)" />
          <path fill="var(--sage)" d="M4 125 Q95 86 193 118L311 108L319 184H1Z" />
          {[32, 58, 122, 144, 226, 290, 314].map((x, i) => (
            <use
              href="#grass"
              transform={`translate(${x} 185) scale(${i % 2 ? -1 : 1} ${i === 2 ? 0.98 : 0.65})`}
            />
          ))}
          <use href="#grass" transform="translate(215 185) rotate(19) scale(.87)" />
          <use href="#cone" transform="translate(156 52) rotate(6)" />
          <use href="#cone" transform="translate(265 106) rotate(-12) scale(.76)" />
          <path
            fill="var(--sage-ink)"
            stroke="var(--sage-ink)"
            stroke-width="3"
            d="M83 185L72 87M77 134Q51 139 34 111Q65 112 77 134Q85 109 115 108Q106 134 77 134M80 160Q57 160 43 141Q70 139 80 160Q94 136 118 136Q103 160 80 160"
          />
          <path d="M74 87L85 185" stroke="#749079" stroke-width="2" />
          <g transform="translate(72 78)">
            <path fill="var(--sage-ink)" d="M-31 10L-13 12Q0 -18 14 12L31 7L2 25Z" />
            <ellipse rx="24" ry="18" fill="#984f78" />
            {[0, 1, 2].map((row) =>
              Array.from({ length: 19 - row * 3 }, (_, i) => (
                <path
                  transform={`translate(0 ${row * 6}) rotate(${(i / (18 - row * 3) - 0.5) * 219}) scale(1 ${1.14 - row * 0.24 - (i % 3) * 0.07})`}
                  d="M0 -2Q-3 -15 -2 -24L-6 -31L-1 -28L0 -36L2 -27L6 -30L2 -23Q1 -10 0 -2"
                  fill={i % 2 ? '#dfaed9' : '#f3c5d5'}
                  stroke="#984f78"
                  stroke-width=".85"
                />
              )),
            )}
          </g>
          <path
            d="M193 185L196 103M195 135L171 115M195 144L225 124M195 159Q225 129 244 141Q215 157 195 159L151 133Q172 133 195 159"
            fill="var(--sage-ink)"
            stroke="var(--sage-ink)"
            stroke-width="3"
          />
          <use href="#umbel" x="197" y="96" />
          <use href="#umbel" transform="translate(157 113) scale(.82)" />
          <use href="#umbel" transform="translate(218 118) scale(.9)" />
          {[12, 35, 62, 101, 116, 138, 179, 216, 239, 266, 288, 312].map((x, i) => (
            <g
              transform={`translate(${x} 188) scale(.72 ${0.42 + (i % 4) * 0.14})`}
              fill={i % 2 ? 'var(--sage-ink)' : '#467775'}
            >
              <use href="#blade" />
              <use href="#blade" transform="scale(-1 .8)" />
              <use href="#blade" transform="rotate(22)" />
            </g>
          ))}
        </g>
        <use href="#arch" fill="none" stroke="var(--sage-ink)" stroke-width="2.5" />
      </svg>
      <span>Free</span>
    </div>
  );
}
