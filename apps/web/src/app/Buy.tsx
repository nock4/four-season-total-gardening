import { useState } from 'preact/hooks';
import { gardenRegion, listsPlant, regions, reopens, sellers, type Region } from '../core/buy';
import { useGardenPlace } from './SunStudy';
import { useStore } from './store';
import './buy.css';

export function BuyLink() {
  return (
    <button
      class="link buy-link"
      onClick={() => {
        const heading = document.getElementById('buy-title');
        heading?.focus({ preventScroll: true });
        heading?.scrollIntoView({ block: 'start' });
      }}
    >
      Where to buy
    </button>
  );
}

export function WhereToBuy({ plant }: { plant?: { id: string; commonName: string } }) {
  const place = useGardenPlace(useStore().session!.project);
  const [choice, setChoice] = useState<string>();
  const first = choice ?? gardenRegion(place) ?? '';
  const list = sellers(first as Region, plant?.id);
  const dates = new Set(
    list.flatMap((s) =>
      plant && s.catalog && listsPlant(s, plant.id)
        ? [
            new Date(s.catalog.checked + 'T12:00:00Z').toLocaleDateString('en-US', {
              month: 'short',
              year: 'numeric',
              timeZone: 'UTC',
            }),
          ]
        : [],
    ),
  );
  const Heading = plant ? 'h3' : 'h2';
  return (
    <section class="buy" aria-labelledby="buy-title">
      <Heading id="buy-title" tabIndex={-1}>
        Where to buy{plant && ` ${plant.commonName.toLowerCase()}`}
      </Heading>
      <p>We don't sell plants and aren't paid by these nurseries. Check stock before you go.</p>
      <label class="no-print">
        Show sellers near{' '}
        <select value={first} onChange={(e) => setChoice(e.currentTarget.value)}>
          <option value="">All Michigan</option>
          {Object.entries(regions).map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      </label>
      {dates.size > 0 ? (
        <p>Seen on their online list, checked {[...dates].join(', ')}. Call ahead.</p>
      ) : (
        plant && <p>We haven’t verified a listing for this plant. Ask these sellers.</p>
      )}
      <ul>
        {list.map((s) => {
          const match = plant && listsPlant(s, plant.id) && s.catalog;
          const month = reopens(s.season);
          return (
            <li key={s.url}>
              <a target="_blank" rel="noopener noreferrer" href={s.url}>
                {s.name} <span aria-hidden="true">↗</span>
              </a>
              <div class="buy-meta">
                {s.city} · {regions[s.region as Region]} · {s.type}
              </div>
              <div>
                {s.sells}. {s.season}
              </div>
              {month && <strong>Closed for the season, reopens {month}.</strong>}
              {match && (
                <div class="buy-proof">
                  <span>On their plant list</span>{' '}
                  <a
                    href={match.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={`Catalog for ${s.name}`}
                  >
                    Catalog ↗
                  </a>
                </div>
              )}
              <span class="buy-domain">{new URL(s.url).hostname}</span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
