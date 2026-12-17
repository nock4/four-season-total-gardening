/** New-garden wizard: site basics -> 6 plain questions -> pick a style -> generated plan. */
import { useState } from 'preact/hooks';
import type { Style } from '@fstg/schemas';
import { saveProject } from '../core/storage';
import { fmtArea, parseLen, toDisplay, type UnitSystem } from '../core/units';
import {
  DEFAULT_ANSWERS,
  openYardArea,
  rankStyles,
  restDefault,
  restPlanting,
  rankStarters,
  styleSuit,
  wizardPlanting,
  wizardStarterPlanting,
  wizardSite,
  type WizardAnswers,
} from '../core/wizard';
import {
  allStarters,
  allStyles,
  ctx,
  openProject,
  run,
  getState,
  setState,
  speciesById,
  toast,
  useStore,
} from './store';
import { suitsText } from './Starters';

interface Choice<T extends string> {
  value: T;
  title: string;
  text: string;
}

function Cards<T extends string>(props: {
  label: string;
  value: T;
  choices: Choice<T>[];
  onPick: (v: T) => void;
}) {
  return (
    <div class="cards" role="radiogroup" aria-label={props.label}>
      {props.choices.map((c) => (
        <button
          key={c.value}
          type="button"
          role="radio"
          aria-checked={props.value === c.value}
          class="choice"
          onClick={() => props.onPick(c.value)}
        >
          <span class="pick-mark" aria-hidden="true">
            {props.value === c.value ? '✓' : ''}
          </span>
          <strong>{c.title}</strong>
          <span>{c.text}</span>
        </button>
      ))}
    </div>
  );
}

const STEPS = ['Your yard', 'Sun', 'Soil', 'Look', 'Upkeep', 'Budget', 'Style'] as const;

export function Wizard() {
  const st = useStore();
  const [a, setA] = useState<WizardAnswers>(DEFAULT_ANSWERS);
  const [step, setStep] = useState(0);
  const [styleId, setStyleId] = useState<string | null>(null);
  const [starterId, setStarterId] = useState<string | null>(null);
  const [err, setErr] = useState('');
  const set = (patch: Partial<WizardAnswers>) => setA({ ...a, ...patch });
  const ranked = rankStyles(allStyles, a);
  const chosen = styleId ?? ranked[0]!.id;
  const next = () => setStep(Math.min(STEPS.length - 1, step + 1));

  const finish = async () => {
    const site = wizardSite(a, ctx);
    await saveProject(site);
    openProject(site);
    const starter = starterId ? allStarters.find((s) => s.id === starterId) : undefined;
    const style = allStyles.find((s) => s.id === chosen)!;
    const name = starter?.name ?? style.name;
    const ok = starter
      ? run(wizardStarterPlanting(site, a, starter.id), `Plant from ${starter.name}`)
      : run(wizardPlanting(site, a, chosen), `Plant in ${style.name}`);
    setState({ mode: 'plant', panel: 'totals' });
    if (ok)
      toast(`Planted your beds: ${name}. Tap anything to change it; Undo takes the planting away.`);
  };

  return (
    <div class="start wizard">
      <div class="start-inner">
        <header class="wiz-head">
          <button
            class="ghost wiz-back"
            onClick={() => (step ? setStep(step - 1) : setState({ screen: 'start' }))}
          >
            ← {step ? 'Back' : 'Cancel'}
          </button>
          <p class="muted small" aria-live="polite">
            Step {step + 1} of {STEPS.length}: {STEPS[step]}
          </p>
        </header>
        <ol class="wiz-dots" aria-hidden="true">
          {STEPS.map((s, i) => (
            <li key={s} class={i === step ? 'on' : i < step ? 'done' : ''} />
          ))}
        </ol>
        {step === 0 && (
          <Basics a={a} set={set} units={st.units} err={err} setErr={setErr} onNext={next} />
        )}
        {step === 1 && (
          <Question title="How much sun do the planting areas get in summer?">
            <Cards
              label="Sun"
              value={a.sun}
              onPick={(v) => (set({ sun: v }), next())}
              choices={[
                { value: 'full', title: 'Full sun', text: '6 or more hours of direct sun' },
                { value: 'part', title: 'Part sun', text: 'About 3 to 6 hours, or bright dappled' },
                { value: 'shade', title: 'Shade', text: 'Under 3 hours; under big trees' },
              ]}
            />
          </Question>
        )}
        {step === 2 && (
          <Question title="What is the soil like, and does it stay wet?">
            <Cards
              label="Soil"
              value={a.soil}
              onPick={(v) => (set({ soil: v }), next())}
              choices={[
                { value: 'sandy', title: 'Sandy, dries fast', text: 'Water runs straight through' },
                {
                  value: 'loam',
                  title: 'Ordinary garden soil',
                  text: 'Crumbly, drains in a few hours',
                },
                { value: 'clay', title: 'Heavy clay', text: 'Sticky when wet, cracks when dry' },
                { value: 'wet', title: 'Stays wet', text: 'Puddles for a day or more after rain' },
              ]}
            />
          </Question>
        )}
        {step === 3 && (
          <Question title="What look do you want?">
            <Cards
              label="Look"
              value={a.look}
              onPick={(v) => (set({ look: v }), setStyleId(null), next())}
              choices={[
                {
                  value: 'flowing',
                  title: 'Wild and flowing',
                  text: 'Grasses and drifts of flowers',
                },
                {
                  value: 'tidy',
                  title: 'Neat and tidy',
                  text: 'Low, clean edges the neighbours get',
                },
                {
                  value: 'woodland',
                  title: 'Woodland',
                  text: 'Layered shrubs, ferns and shade flowers',
                },
                { value: 'edible', title: 'Food and birds', text: 'Berries, nuts and tea herbs' },
                { value: 'rain', title: 'Soaks up rain', text: 'Plants that love wet spots' },
              ]}
            />
          </Question>
        )}
        {step === 4 && (
          <Question title="How much time for upkeep?">
            <Cards
              label="Upkeep"
              value={a.upkeep}
              onPick={(v) => (set({ upkeep: v }), next())}
              choices={[
                { value: 'low', title: 'A little', text: 'A spring cut-back and some weeding' },
                { value: 'medium', title: 'Some', text: 'An hour or two a month in season' },
                { value: 'high', title: 'Plenty', text: 'I enjoy tending lots of kinds of plants' },
              ]}
            />
          </Question>
        )}
        {step === 5 && (
          <Question title="What budget feels right for plants?">
            <Cards
              label="Budget"
              value={a.budget}
              onPick={(v) => (set({ budget: v }), next())}
              choices={[
                { value: 'low', title: 'Keep it small', text: 'Narrow beds, fewer shrubs' },
                { value: 'medium', title: 'Middle', text: 'Beds about 9 ft deep' },
                { value: 'high', title: 'Go big', text: 'Deep beds, more shrubs and extras' },
              ]}
            />
          </Question>
        )}
        {step === 6 && (
          <section aria-labelledby="style-h">
            <h2 id="style-h">Pick a style</h2>
            <p class="muted small">
              The first one matches your answers. Every plant is checked against your sun and soil;
              you can change anything afterwards.
            </p>
            <div class="cards styles" role="radiogroup" aria-label="Style">
              {ranked.map((s, i) => (
                <StyleCard
                  key={s.id}
                  s={s}
                  best={i === 0}
                  suit={styleSuit(s, a)}
                  on={!starterId && chosen === s.id}
                  onPick={() => (setStyleId(s.id), setStarterId(null))}
                />
              ))}
            </div>
            <h3 id="wiz-starters-h">Or start from a plan</h3>
            <p class="muted small">
              A ready-made plan, fitted to the beds above and checked against your sun and soil.
            </p>
            <div class="cards styles compact" role="radiogroup" aria-labelledby="wiz-starters-h">
              {rankStarters(allStarters, a).map((s) => (
                <button
                  key={s.id}
                  type="button"
                  role="radio"
                  class="choice"
                  data-starter={s.id}
                  aria-checked={starterId === s.id}
                  onClick={() => setStarterId(starterId === s.id ? null : s.id)}
                >
                  <span class="pick-mark" aria-hidden="true">
                    {starterId === s.id ? '✓' : ''}
                  </span>
                  <strong>{s.name}</strong>
                  <span>{suitsText(s)}</span>
                </button>
              ))}
            </div>
            <RestOfYard a={a} set={set} units={st.units} />
            <div class="row end sticky-go">
              <button class="primary big" onClick={() => void finish()}>
                Make my plan
              </button>
            </div>
          </section>
        )}
      </div>
    </div>
  );
}

function Question(props: { title: string; children: preact.ComponentChildren }) {
  return (
    <section>
      <h2>{props.title}</h2>
      {props.children}
    </section>
  );
}

const SUIT = ['Not a natural fit here', 'Workable here', 'Suits your yard'];

function StyleCard(props: {
  s: Style;
  suit: 0 | 1 | 2;
  best: boolean;
  on: boolean;
  onPick: () => void;
}) {
  const { s } = props;
  return (
    <button
      type="button"
      role="radio"
      aria-checked={props.on}
      class="choice style-card"
      onClick={props.onPick}
      data-style={s.id}
    >
      <span class="pick-mark" aria-hidden="true">
        {props.on ? '✓' : ''}
      </span>
      <strong>{s.name}</strong>
      {props.best ? (
        <span class="suit suit-best">Best match</span>
      ) : props.suit < 2 ? (
        <span class={`suit suit-${props.suit}`}>{SUIT[props.suit]}</span>
      ) : null}
      <span>{s.promise}</span>
      <span class="muted small">
        Key plants: {s.keyPlants.map((k) => speciesById.get(k.id)?.commonName ?? k.id).join(', ')}
      </span>
    </button>
  );
}

function Basics(props: {
  a: WizardAnswers;
  set: (p: Partial<WizardAnswers>) => void;
  units: UnitSystem;
  err: string;
  setErr: (s: string) => void;
  onNext: () => void;
}) {
  const { a, set, units } = props;
  const [v, setV] = useState({
    w: String(toDisplay(a.lotWidth, units)),
    d: String(toDisplay(a.lotDepth, units)),
    hw: String(toDisplay(a.houseWidth, units)),
    hd: String(toDisplay(a.houseDepth, units)),
    sb: String(toDisplay(a.setback, units)),
  });
  const field = (k: keyof typeof v, label: string) => (
    <label class="field">
      {label} ({units})
      <input
        inputMode="decimal"
        value={v[k]}
        onInput={(e) => setV({ ...v, [k]: (e.target as HTMLInputElement).value })}
      />
    </label>
  );
  const submit = (e: Event) => {
    e.preventDefault();
    const n = {
      w: parseLen(v.w, units),
      d: parseLen(v.d, units),
      hw: parseLen(v.hw, units),
      hd: parseLen(v.hd, units),
      sb: parseLen(v.sb, units),
    };
    if (Object.values(n).some((x) => !x || x <= 0))
      return props.setErr('Fill in every size, like 50 or 12 ft 6 in.');
    if (n.w! > 300 || n.d! > 300) return props.setErr('That is bigger than this app handles well.');
    if (n.hw! > n.w! - 1 || n.hd! + n.sb! > n.d! - 2)
      return props.setErr("The house doesn't fit on the lot; check the sizes.");
    props.setErr('');
    set({ lotWidth: n.w!, lotDepth: n.d!, houseWidth: n.hw!, houseDepth: n.hd!, setback: n.sb! });
    props.onNext();
  };
  return (
    <form class="new-form" onSubmit={submit} aria-labelledby="basics-h">
      <h2 id="basics-h">Tell us about your yard</h2>
      <p class="muted small">
        Rough sizes are fine. You can trace the real shapes later. Nothing leaves this device.
      </p>
      <label class="field">
        Name
        <input
          value={a.name}
          placeholder="My garden"
          onInput={(e) => set({ name: (e.target as HTMLInputElement).value })}
        />
      </label>
      <div class="seg units" role="radiogroup" aria-label="Units">
        {(['ft', 'm'] as const).map((u) => (
          <button
            key={u}
            type="button"
            role="radio"
            aria-checked={units === u}
            onClick={() => {
              const conv = (s: string) => {
                const m = parseLen(s, units);
                return m ? String(toDisplay(m, u)) : s;
              };
              setV({ w: conv(v.w), d: conv(v.d), hw: conv(v.hw), hd: conv(v.hd), sb: conv(v.sb) });
              setState({ units: u });
            }}
          >
            {u === 'ft' ? 'Feet' : 'Metres'}
          </button>
        ))}
      </div>
      <div class="row">
        {field('w', 'Lot width')}
        {field('d', 'Lot depth')}
      </div>
      <div class="row">
        {field('hw', 'House width')}
        {field('hd', 'House depth')}
      </div>
      {field('sb', 'Front yard depth (street to house)')}
      <label class="check">
        <input
          type="checkbox"
          checked={a.driveway}
          onChange={(e) => set({ driveway: (e.target as HTMLInputElement).checked })}
        />{' '}
        There is a driveway beside the house
      </label>
      <label class="check">
        <input
          type="checkbox"
          checked={!!a.roadSalt}
          onChange={(e) => set({ roadSalt: (e.target as HTMLInputElement).checked })}
        />{' '}
        Near a salted road or sidewalk
        <span class="muted small">
          {' '}
          (plans then favour salt-tolerant plants and say which ones aren't checked yet)
        </span>
      </label>
      <fieldset class="where">
        <legend>Where do you want to plant?</legend>
        <Cards
          label="Where to plant"
          value={a.where}
          onPick={(w) => set({ where: w })}
          choices={[
            { value: 'front', title: 'Front yard', text: 'Facing the street' },
            { value: 'back', title: 'Back yard', text: 'Behind the house' },
            { value: 'both', title: 'Both', text: 'Front and back' },
          ]}
        />
      </fieldset>
      {props.err && <p class="error">{props.err}</p>}
      <div class="row end">
        <button type="submit" class="primary">
          Next
        </button>
      </div>
    </form>
  );
}

/** Re-plant existing beds in a style (same applyStyle command the wizard uses). */
export function RestyleDialog() {
  const st = useStore();
  const p = st.session!.project;
  const [styleId, setStyleId] = useState(p.styleId ?? allStyles[0]!.id);
  const [kind, setKind] = useState<'style' | 'starter'>(p.starter ? 'starter' : 'style');
  const [starterId, setStarterId] = useState(p.starter?.id ?? allStarters[0]!.id);
  const [beds, setBeds] = useState<string[]>(p.planting.beds.map((b) => b.id));
  const [upkeep, setUpkeep] = useState<WizardAnswers['upkeep']>('medium');
  const [budget, setBudget] = useState<WizardAnswers['budget']>('medium');
  const close = () => setState({ dialog: null });
  const apply = () => {
    if (kind === 'starter') {
      const sp = allStarters.find((x) => x.id === starterId)!;
      if (
        run(
          [{ type: 'applyStarter', starterId, beds, upkeep, budget }],
          `Plant beds from ${sp.name}`,
        )
      ) {
        close();
        setState({ fitRev: getState().fitRev + 1, fitTo: 'auto' });
        toast(
          `Planted ${beds.length} bed${beds.length === 1 ? '' : 's'} from ${sp.name}, fitted to each bed.`,
        );
      }
      return;
    }
    const s = allStyles.find((x) => x.id === styleId)!;
    if (run([{ type: 'applyStyle', styleId, beds, upkeep, budget }], `Restyle beds as ${s.name}`)) {
      close();
      setState({ fitRev: getState().fitRev + 1, fitTo: 'auto' });
      toast(`Re-planted ${beds.length} bed${beds.length === 1 ? '' : 's'} as ${s.name}.`);
    }
  };
  const lvl = (label: string, v: string, on: (x: 'low' | 'medium' | 'high') => void) => (
    <div class="seg" role="radiogroup" aria-label={label}>
      {(['low', 'medium', 'high'] as const).map((x) => (
        <button key={x} role="radio" aria-checked={v === x} onClick={() => on(x)}>
          {x === 'low' ? 'Low' : x === 'medium' ? 'Medium' : 'High'}
        </button>
      ))}
    </div>
  );
  return (
    <div class="modal-back" onClick={(e) => e.target === e.currentTarget && close()}>
      <div class="dialog wide" role="dialog" aria-modal="true" aria-labelledby="rs-title">
        <h2 id="rs-title">Plant beds in a style or from a plan</h2>
        {!p.planting.beds.length ? (
          <p>Draw a bed first (Plant mode, Bed tool), then come back here.</p>
        ) : (
          <>
            <p class="muted small">
              Replaces what a style planted before in the chosen beds. Plants you placed by hand
              stay. Undo puts everything back.
            </p>
            <div class="seg" role="radiogroup" aria-label="Plant from">
              <button role="radio" aria-checked={kind === 'style'} onClick={() => setKind('style')}>
                A style
              </button>
              <button
                role="radio"
                aria-checked={kind === 'starter'}
                onClick={() => setKind('starter')}
              >
                A starter plan
              </button>
            </div>
            {kind === 'starter' && (
              <div class="cards styles compact" role="radiogroup" aria-label="Starter plan">
                {allStarters.map((s) => (
                  <button
                    key={s.id}
                    role="radio"
                    class="choice"
                    aria-checked={starterId === s.id}
                    onClick={() => setStarterId(s.id)}
                  >
                    <strong>{s.name}</strong>
                    <span>{suitsText(s)}</span>
                  </button>
                ))}
              </div>
            )}
            {kind === 'style' && (
              <div class="cards styles compact" role="radiogroup" aria-label="Style">
                {allStyles.map((s) => (
                  <button
                    key={s.id}
                    role="radio"
                    class="choice"
                    aria-checked={styleId === s.id}
                    onClick={() => setStyleId(s.id)}
                  >
                    <strong>{s.name}</strong>
                    <span>{s.promise}</span>
                  </button>
                ))}
              </div>
            )}
            <fieldset>
              <legend>Beds</legend>
              {p.planting.beds.map((b) => (
                <label key={b.id} class="check">
                  <input
                    type="checkbox"
                    checked={beds.includes(b.id)}
                    onChange={(e) =>
                      setBeds(
                        (e.target as HTMLInputElement).checked
                          ? [...beds, b.id]
                          : beds.filter((x) => x !== b.id),
                      )
                    }
                  />{' '}
                  {b.label ?? b.id}
                </label>
              ))}
            </fieldset>
            <p class="small">Upkeep</p>
            {lvl('Upkeep', upkeep, setUpkeep)}
            <p class="small">Budget</p>
            {lvl('Budget', budget, setBudget)}
          </>
        )}
        <div class="row end">
          <button class="ghost" onClick={close}>
            Cancel
          </button>
          {p.planting.beds.length > 0 && (
            <button class="primary" disabled={!beds.length} onClick={apply}>
              Plant {beds.length} bed{beds.length === 1 ? '' : 's'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/** The yard that is not a bed yet: make it meadow, lawn, or leave it for later. */
function RestOfYard(props: {
  a: WizardAnswers;
  set: (p: Partial<WizardAnswers>) => void;
  units: UnitSystem;
}) {
  const { a, set, units } = props;
  const open = openYardArea(wizardSite(a, ctx), a);
  if (open < 20) return null;
  const v = restDefault(a);
  const opts: Choice<'meadow' | 'lawn' | 'leave'>[] = [
    ...(a.where !== 'front'
      ? [
          {
            value: 'meadow' as const,
            title: restPlanting(a.look).title,
            text:
              a.look === 'woodland' && (a.sun === 'shade' || a.soil === 'wet')
                ? 'Grass struggles in shade and wet ground. Plant the open back yard in the same style, with a strip to walk'
                : 'Plant the open back yard in the same style, with a mown strip to walk',
          },
        ]
      : []),
    { value: 'lawn', title: 'Keep it lawn', text: 'Mown grass around the beds' },
    { value: 'leave', title: 'Leave it for now', text: 'Draw it yourself later' },
  ];
  return (
    <section class="rest-of-yard" aria-labelledby="rest-h">
      <h3 id="rest-h">The rest of the yard</h3>
      <p class="muted small">
        About {fmtArea(open, units)} isn't a bed, house or paving yet. Turn it into{' '}
        {restPlanting(a.look).title.replace('Back yard ', '')} or lawn?
      </p>
      <Cards
        label="The rest of the yard"
        value={v}
        onPick={(r) => set({ rest: r })}
        choices={opts}
      />
    </section>
  );
}
