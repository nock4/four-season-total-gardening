import { Label } from './Catalogue';
/**
 * Care calendar: this month's jobs in the Inspector's Garden view, and a full-screen sheet
 * (one printed page per season) with an .ics file to add to your own calendar. Built on
 * this device from the plan's plants; no server, no reminders sent.
 */
import { useMemo } from 'preact/hooks';
import {
  bloomLine,
  careFor,
  SEASONS,
  yearsLabel,
  type CarePlan,
  type CareTask,
} from '../core/care';
import { careIcs } from '../core/ics';
import { downloadText } from './download';
import { setState, speciesById, toast, useStore } from './store';
import './care.css';

const thisMonth = () => new Date().getMonth() + 1;

function useCare(): CarePlan {
  const st = useStore();
  const p = st.session!.project;
  return useMemo(() => careFor(p, speciesById), [p]);
}

function slug(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'garden'
  );
}

/** Download the two-year care calendar as an .ics file. */
export function downloadCareIcs(plan: CarePlan, name: string, id: string): void {
  const now = new Date();
  const text = careIcs(plan, {
    startYear: now.getFullYear(),
    startMonth: now.getMonth() + 1,
    garden: name.trim() || 'My garden',
    uid: id,
    now,
  });
  downloadText(`${slug(name)}-care.ics`, text, 'text/calendar');
  toast('Calendar file saved. Open it to add the dates to your calendar.');
}

function Task({ t }: { t: CareTask }) {
  const yl = yearsLabel(t);
  return (
    <li class={`care-task care-${t.kind}`}>
      <strong>{t.title}</strong>
      {yl && <span class="care-yr">{yl}</span>}
      <span class="care-detail">{t.detail}</span>
      {t.plants.length > 0 && <span class="care-plants">{t.plants.join(', ')}</span>}
    </li>
  );
}

/** The Garden view's Care section: this month and what's in bloom. */
export function CareSection({ month }: { month: number }) {
  const plan = useCare();
  if (!plan.plantCount) return null;
  const m = plan.months[(month || thisMonth()) - 1]!;
  const current = !month || month === thisMonth();
  return (
    <section
      class="care-now"
      aria-label={current ? 'Care this month' : `Care in ${m.name}`}
      data-testid="care-section"
    >
      <h3 class="insp-sub">
        Care in {m.name}
        {current ? ' (this month)' : ''}
      </h3>
      <ul class="care-list">
        {m.tasks.slice(0, 4).map((t, i) => (
          <li key={i}>
            {t.title}
            {yearsLabel(t) && <span class="care-yr">{yearsLabel(t)}</span>}
          </li>
        ))}
      </ul>
      <p class="small muted">{bloomLine(m) || 'Nothing in bloom this month.'}</p>
      <button data-testid="care-open" onClick={() => setState({ dialog: 'care' })}>
        Care calendar
      </button>
    </section>
  );
}

/** The full care calendar: one page per season, printable. */
export function CareSheet() {
  const st = useStore();
  const p = st.session!.project;
  const plan = useCare();
  const now = thisMonth();
  const close = () => setState({ dialog: null });
  return (
    <div class="print-sheet care-sheet" data-testid="care-sheet">
      <div class="print-bar no-print">
        <button class="ghost" onClick={close}>
          ← Back to the plan
        </button>
        <button class="primary" onClick={() => window.print()}>
          Print or save as PDF
        </button>
        <button
          data-testid="care-ics"
          disabled={!plan.plantCount}
          onClick={() => downloadCareIcs(plan, p.name, p.id)}
        >
          Add to my calendar (.ics)
        </button>
        <p class="muted small">
          The calendar file puts an all-day note on the 1st of each month for the next two years.
        </p>
      </div>
      {!plan.plantCount ? (
        <section class="sheet">
          <h1>Care calendar</h1>
          <p>No plants in this garden yet. Plant a bed and its care shows up here.</p>
        </section>
      ) : (
        SEASONS.map((s, i) => (
          <section class="sheet care-season" key={s.id} data-testid={`care-${s.id}`}>
            <header class="sheet-head">
              <Label title="Care calendar" number={i + 1} />
              <h1>{s.name} care</h1>
              <p>
                {p.name.trim() || 'My garden'} · southeast Michigan timing · {plan.plantCount}{' '}
                different plants
              </p>
            </header>
            {s.months.map((mn) => {
              const m = plan.months[mn - 1]!;
              return (
                <article
                  class={`care-month${mn === now ? ' now' : ''}`}
                  key={mn}
                  aria-label={m.name}
                >
                  <h2>
                    {m.name}
                    {mn === now && <span class="care-nowtag">This month</span>}
                  </h2>
                  {m.tasks.length ? (
                    <ul class="care-tasks">
                      {m.tasks.map((t, i) => (
                        <Task key={i} t={t} />
                      ))}
                    </ul>
                  ) : (
                    <p class="small muted">Nothing to do.</p>
                  )}
                  {m.blooming.length > 0 && <p class="care-bloom small">{bloomLine(m)}</p>}
                </article>
              );
            })}
            {s.id === 'winter' && (
              <p class="small muted">
                Watering is for the first two growing seasons after planting; after that, native
                plants in the right spot only need water in a long drought.
              </p>
            )}
          </section>
        ))
      )}
    </div>
  );
}
