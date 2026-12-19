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
              d="M-24 0Q-16 6 0 22Q11 7 24 0M-15 0L0 22V0M0 22L15 0M-7 0L0 22L7 0"
              stroke="var(--sage-ink)"
              fill="none"
            />
            {[0, 1].map((row) =>
              Array.from({ length: 6 + row }, (_, i) => (
                <g
                  transform={`translate(${(i - (5 + row) / 2) * 8} ${row * 6 - 6 + (i % 2)}) rotate(${i * 23})`}
                >
                  <path
                    d="M0 -5L1.5 -1.7L5 -1.5L2 .8L3 4L0 2L-3 4L-2 .8L-5 -1.5L-1.5 -1.7Z"
                    fill={row === 1 ? '#fb8420' : '#eb600d'}
                    stroke="#b94810"
                    stroke-width=".7"
                  />
                  <circle r="1.6" fill="#ffcf54" />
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
          <path d="M74 87L85 185" stroke="#749079" stroke-width="2.5" stroke-linecap="square" />
          <g transform="translate(76 82) rotate(-6)">
            <path
              fill="var(--sage-ink)"
              d="M0 17Q-16 19 -34 5L-13 8L-27 -6L20 -4L14 8L35 1Q23 16 0 17"
            />
            <ellipse rx="22" ry="13" fill="#754165" />
            {[12, 14, 11].map((count, row) =>
              Array.from({ length: count }, (_, i) => {
                const t = (2 * i) / (count - 1) - 1;
                const bend = t * (36 + 14 * row) + 8 * Math.sin(i * 5 + row);
                return (
                  <path
                    transform={`translate(${t * 20} ${row * 6 - 5 + t * t * 5}) rotate(${bend}) scale(${t < 0 ? -1 : 1} ${1.1 - row * 0.18 + 0.16 * Math.sin(i * 4 + row)})`}
                    d="M-2 1Q-4 -11 2 -21Q5 -26 4 -32Q9 -29 6 -22L12 -23Q10 -19 5 -19Q0 -10 2 1Z"
                    fill={['#bd91cc', '#e3b7e7', '#d6a6df'][(i + row) % 3]}
                    stroke="#814970"
                    stroke-width=".85"
                  />
                );
              }),
            )}
            <path
              fill="#749079"
              stroke="var(--sage-ink)"
              d="M0 17Q-12 21 -25 12L-7 14L-14 7L1 13L17 6L9 14L26 10Q15 19 0 17Z"
            />
          </g>
          <path
            d="M193 185L205 132M198 159L148 139M195 159Q225 129 244 141Q215 157 195 159L151 133Q172 133 195 159"
            fill="var(--sage-ink)"
            stroke="var(--sage-ink)"
            stroke-width="3"
          />
          <use href="#umbel" x="205" y="110" />
          <use href="#umbel" transform="translate(148 121) scale(.82)" />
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
