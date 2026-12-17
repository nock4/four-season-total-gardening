/** The plant card's photo: primary photo at the top, tap to see the second, credit below. */
import { useState } from 'preact/hooks';
import type { Species } from '@fstg/schemas';
import { photoCredits } from '@fstg/region-us-mi-se';
import { photoAltText, photoCreditText, photoUrl } from '../core/card';
import './cardPhoto.css';

export function CardPhoto({ s }: { s: Species }) {
  const photos = photoCredits.photos[s.id] ?? [];
  const [i, setI] = useState(0);
  if (photos.length === 0) return null;
  const n = i % photos.length;
  const p = photos[n]!;
  const img = (
    <img
      src={photoUrl(p.file)}
      alt={photoAltText(s)}
      width={p.width}
      height={p.height}
      loading="lazy"
      decoding="async"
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
