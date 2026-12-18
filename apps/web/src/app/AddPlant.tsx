/**
 * "Add a plant": the form for a plant that isn't in the list. Saving runs one command
 * (addUserPlant, or updateUserPlant when editing), so it undoes like any other edit. The
 * plant lives in this garden's file, marked "Your entry · not reviewed".
 */
import { useState } from 'preact/hooks';
import type { LightLevel, Moisture, SoilTexture } from '@fstg/schemas';
import { MONTHS } from '../core/plants';
import { fmtFtIn, parseLen } from '../core/units';
import {
  draftOf,
  emptyDraft,
  USER_KINDS,
  userPlantId,
  validateUserPlant,
  type UserPlantDraft,
} from '../core/userPlants';
import { usePlant } from './actions';
import { run, setState, speciesById, toast, useStore } from './store';
import './addplant.css';

const LIGHTS: [LightLevel, string][] = [
  ['full', 'Full sun'],
  ['part', 'Part sun'],
  ['shade', 'Shade'],
];
const WATERS: [Moisture, string][] = [
  ['dry', 'Dry'],
  ['medium', 'Average'],
  ['wet', 'Wet'],
];
const SOILS: [SoilTexture, string][] = [
  ['sand', 'Sandy'],
  ['loam', 'Loam'],
  ['clay', 'Clay'],
];

const toggle = <T,>(xs: T[], x: T) => (xs.includes(x) ? xs.filter((y) => y !== x) : [...xs, x]);

/** Shrink a picture on this device to a small JPEG data URL (it never leaves the device). */
async function shrinkPhoto(f: File): Promise<string> {
  const url = URL.createObjectURL(f);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const k = Math.min(1, 480 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(img.naturalWidth * k));
    c.height = Math.max(1, Math.round(img.naturalHeight * k));
    c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.8);
  } finally {
    URL.revokeObjectURL(url);
  }
}

function Chips<T extends string>(props: {
  name: string;
  options: [T, string][];
  value: T[];
  onChange: (v: T[]) => void;
}) {
  return (
    <div class="ap-chips" role="group" aria-label={props.name}>
      {props.options.map(([id, label]) => (
        <button
          key={id}
          type="button"
          class="chip"
          aria-pressed={props.value.includes(id)}
          onClick={() => props.onChange(toggle(props.value, id))}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

export function AddPlantForm() {
  const st = useStore();
  const form = st.plantForm!;
  const p = st.session!.project;
  const u = st.units;
  const editing = form.editId ? p.userPlants?.find((x) => x.id === form.editId) : undefined;
  const [d, setD] = useState<UserPlantDraft>(() =>
    editing ? draftOf(editing) : emptyDraft(form.name),
  );
  const [h, setH] = useState(editing ? fmtFtIn(editing.height, u) : '');
  const [w, setW] = useState(editing ? fmtFtIn(editing.spread, u) : '');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const set = (patch: Partial<UserPlantDraft>) => {
    setD({ ...d, ...patch });
    setErrors({});
  };
  const close = () => setState({ plantForm: null });
  const unitHint = u === 'ft' ? 'e.g. 3 ft or 2 ft 6 in' : 'e.g. 0.9 m';

  const save = () => {
    const height = parseLen(h, u) ?? undefined;
    const spread = parseLen(w, u) ?? undefined;
    const draft = {
      ...d,
      ...(height !== undefined ? { height } : {}),
      ...(spread !== undefined ? { spread } : {}),
    };
    const taken = new Set([...speciesById.keys(), ...(p.userPlants ?? []).map((x) => x.id)]);
    const id = editing?.id ?? userPlantId(d.commonName, taken);
    const r = validateUserPlant(draft, id);
    if (!r.ok) {
      setErrors(r.errors);
      return;
    }
    const ok = editing
      ? run([{ type: 'updateUserPlant', plant: r.plant }], `Edit ${r.plant.commonName}`)
      : run([{ type: 'addUserPlant', plant: r.plant }], `Add ${r.plant.commonName}`);
    if (!ok) return;
    close();
    if (!editing) {
      usePlant(r.plant.id);
      toast(`${r.plant.commonName} added to Your plants. Tap a bed to place it.`);
    } else toast(`Saved ${r.plant.commonName}.`);
  };
  const remove = () => {
    if (!editing) return;
    if (run([{ type: 'removeUserPlant', id: editing.id }], `Delete ${editing.commonName}`)) {
      close();
      setState({ infoId: null, plantId: st.plantId === editing.id ? null : st.plantId });
      toast(`Deleted ${editing.commonName}.`);
    }
  };
  const err = (k: string) =>
    errors[k] ? (
      <span class="ap-err" role="alert">
        {errors[k]}
      </span>
    ) : null;

  return (
    <div class="modal-back" onClick={(e) => e.target === e.currentTarget && close()}>
      <form
        class="dialog addplant"
        role="dialog"
        aria-modal="true"
        aria-labelledby="ap-title"
        data-testid="add-plant-form"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
        onKeyDown={(e) => e.key === 'Escape' && close()}
      >
        <h2 id="ap-title">{editing ? `Edit ${editing.commonName}` : 'Add a plant'}</h2>
        <p class="muted small">
          For this garden only. It will show as “Your entry · not reviewed”: never as a Michigan
          native, and nobody has checked whether it is safe for people or pets.
        </p>
        <label class="field">
          Common name
          <input
            value={d.commonName}
            maxLength={80}
            autoFocus
            onInput={(e) => set({ commonName: (e.target as HTMLInputElement).value })}
          />
          {err('commonName')}
        </label>
        <label class="field">
          Latin name <span class="muted">(optional)</span>
          <input
            value={d.scientificName ?? ''}
            maxLength={120}
            onInput={(e) => set({ scientificName: (e.target as HTMLInputElement).value })}
          />
        </label>
        <fieldset class="field">
          <legend>Kind of plant</legend>
          <div class="ap-chips" role="group" aria-label="Kind of plant">
            {USER_KINDS.map((k) => (
              <button
                key={k.id}
                type="button"
                class="chip"
                aria-pressed={d.kind === k.id}
                onClick={() => set({ kind: k.id })}
              >
                {k.label}
              </button>
            ))}
          </div>
          {err('kind')}
        </fieldset>
        <div class="ap-row">
          <label class="field">
            Height
            <input
              value={h}
              placeholder={unitHint}
              inputMode="decimal"
              onInput={(e) => {
                setH((e.target as HTMLInputElement).value);
                setErrors({});
              }}
            />
            {err('height')}
          </label>
          <label class="field">
            Width
            <input
              value={w}
              placeholder={unitHint}
              inputMode="decimal"
              onInput={(e) => {
                setW((e.target as HTMLInputElement).value);
                setErrors({});
              }}
            />
            {err('spread')}
          </label>
        </div>
        <fieldset class="field">
          <legend>Light</legend>
          <Chips
            name="Light"
            options={LIGHTS}
            value={d.light}
            onChange={(light) => set({ light })}
          />
          {err('light')}
        </fieldset>
        <fieldset class="field">
          <legend>Water</legend>
          <Chips
            name="Water"
            options={WATERS}
            value={d.water}
            onChange={(water) => set({ water })}
          />
          {err('water')}
        </fieldset>
        <fieldset class="field">
          <legend>
            Soil <span class="muted">(optional)</span>
          </legend>
          <Chips name="Soil" options={SOILS} value={d.soil} onChange={(soil) => set({ soil })} />
        </fieldset>
        <fieldset class="field">
          <legend>
            Blooms <span class="muted">(optional)</span>
          </legend>
          <div class="ap-months" role="group" aria-label="Bloom months">
            {MONTHS.map((m, i) => (
              <button
                key={m}
                type="button"
                class="chip"
                aria-pressed={d.bloomMonths.includes(i + 1)}
                onClick={() => set({ bloomMonths: toggle(d.bloomMonths, i + 1) })}
              >
                {m}
              </button>
            ))}
          </div>
          <label class="ap-colour">
            Flower colour
            <input
              type="color"
              value={d.bloomColour ?? '#8a9a5b'}
              onInput={(e) => set({ bloomColour: (e.target as HTMLInputElement).value })}
            />
          </label>
        </fieldset>
        <label class="field">
          Notes <span class="muted">(optional)</span>
          <textarea
            rows={2}
            maxLength={1000}
            value={d.notes ?? ''}
            onInput={(e) => set({ notes: (e.target as HTMLTextAreaElement).value })}
          />
        </label>
        <div class="field ap-photo">
          <span>
            Photo <span class="muted">(optional, stays on this device and in your file)</span>
          </span>
          {d.photo && <img src={d.photo} alt="" width={72} height={72} />}
          <input
            type="file"
            accept="image/*"
            aria-label="Photo"
            onChange={async (e) => {
              const f = (e.target as HTMLInputElement).files?.[0];
              if (!f) return;
              try {
                set({ photo: await shrinkPhoto(f) });
              } catch {
                toast('Couldn’t read that picture.', 'error');
              }
            }}
          />
          {d.photo && (
            <button type="button" class="link" onClick={() => set({ photo: undefined })}>
              Remove photo
            </button>
          )}
        </div>
        {err('form')}
        <div class="ap-actions">
          {editing && (
            <button type="button" class="danger ghost" onClick={remove}>
              Delete
            </button>
          )}
          <span class="ap-gap" />
          <button type="button" class="ghost" onClick={close}>
            Cancel
          </button>
          <button type="submit" class="primary" data-testid="add-plant-save">
            {editing ? 'Save' : 'Add plant'}
          </button>
        </div>
      </form>
    </div>
  );
}
