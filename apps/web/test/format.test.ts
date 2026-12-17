import { describe, expect, it } from 'vitest';
import { M_PER_FT } from '@fstg/schemas';
import { fmtFtIn } from '../src/core/units';
import { offsetText } from '../src/core/install';
import { edibleText, safetyNote, toxicText } from '../src/core/plants';

const inch = M_PER_FT / 12;

describe('fmtFtIn across 0 to 2 ft', () => {
  it('reads every whole inch from 0 to 24 correctly', () => {
    for (let i = 0; i <= 24; i++) {
      const want =
        i === 0
          ? '0 ft'
          : i < 12
            ? `${i} in`
            : i % 12
              ? `${Math.floor(i / 12)} ft ${i % 12} in`
              : `${i / 12} ft`;
      expect(fmtFtIn(i * inch, 'ft')).toBe(want);
      // tiny float noise either side never flips the unit
      expect(fmtFtIn(i * inch + 1e-9, 'ft')).toBe(want);
      expect(fmtFtIn(Math.max(0, i * inch - 1e-9), 'ft')).toBe(want);
    }
  });
  it('rounds to the nearest inch and carries 11.6 in up to 1 ft', () => {
    expect(fmtFtIn(11.4 * inch, 'ft')).toBe('11 in');
    expect(fmtFtIn(11.6 * inch, 'ft')).toBe('1 ft');
    expect(fmtFtIn(23.6 * inch, 'ft')).toBe('2 ft');
    expect(fmtFtIn(0.4 * inch, 'ft')).toBe('0 ft');
  });
  it('never mixes inches into the feet slot in offsets', () => {
    expect(offsetText({ east: -11 * inch, south: 12 * inch }, 'ft')).toBe('11 in west, 1 ft south');
    expect(offsetText({ east: -(14 * 12 + 1) * inch, south: 0 }, 'ft')).toBe(
      '14 ft 1 in west, 0 ft south',
    );
  });
});

describe('safety wording', () => {
  it('null is "Not checked yet", never "No" or "Not known to be toxic"', () => {
    expect(toxicText(null)).toBe('Not checked yet');
    expect(edibleText(null)).toBe('Not checked yet');
    expect(toxicText(true)).toMatch(/^Yes/);
    expect(toxicText(false)).toBe('Not known to be toxic');
    expect(edibleText(false)).toBe('No');
  });
  it('does not repeat "Not checked yet" from the note', () => {
    expect(safetyNote('Not checked yet. Do not forage.')).toBe(' (Do not forage.)');
    expect(safetyNote(undefined)).toBe('');
  });
});
