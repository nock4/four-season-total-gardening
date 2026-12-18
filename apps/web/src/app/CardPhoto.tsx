/**
 * The plant card's photo: primary photo at the top, tap to see the second, credit below.
 * `eager` loads at once (the desktop Inspector: a lazy image inside a scrolling panel could
 * wait to load). A photo that fails is skipped; if none load, the whole box (and its
 * credit) collapses rather than leaving an empty frame.
 */
import { useState } from 'preact/hooks';
import type { Species } from '@fstg/schemas';
import { photoCredits } from '@fstg/region-us-mi-se';
import { photoAltText, photoCreditText, photoUrl } from '../core/card';
import './cardPhoto.css';

export function CardPhoto({ s, eager = false }: { s: Species; eager?: boolean }) {
  const all = photoCredits.photos[s.id] ?? [];
  const [i, setI] = useState(0);
  const [failed, setFailed] = useState<readonly string[]>([]);
  const photos = all.filter((x) => !failed.includes(x.file));
  if (photos.length === 0) return null;
  const n = i % photos.length;
  const p = photos[n]!;
  const img = (
    <img
      src={photoUrl(p.file)}
      alt={photoAltText(s)}
      width={p.width}
      height={p.height}
      loading={eager ? 'eager' : 'lazy'}
      decoding="async"
      onError={() => setFailed((f) => [...f, p.file])}
    />
  );
  return (
    <figure class="card-photo" data-testid="card-photo">
      {photos.length > 1 ? (
        <button
          type="button"
          class="card-photo-btn"
          onClick={() => setI(n + 1)}
          title="Tap for the next photo"
          aria-label={`${photoAltText(s)}: photo ${n + 1} of ${photos.length}, tap for the next one`}
        >
          {img}
          <span class="card-photo-count" aria-hidden="true">
            {n + 1}/{photos.length}
          </span>
        </button>
      ) : (
        img
      )}
      <figcaption class="muted small" data-testid="photo-credit">
        <a href={p.sourceUrl} target="_blank" rel="noopener noreferrer" title={p.credit}>
          {photoCreditText(p)}
        </a>
      </figcaption>
    </figure>
  );
}
