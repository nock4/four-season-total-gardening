import { describe, expect, it } from 'vitest';
import { M_PER_FT } from '@fstg/schemas';
import { fmtFtIn } from '../src/core/units';
import { offsetText, printScale, sizeText, typicalGap } from '../src/core/install';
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

describe('print sheet helpers', () => {
  it('picks a standard scale that fits Letter', () => {
    const ft = 0.3048;
    // 60 x 100 ft lot plus margins -> 1 in = 16 ft (100/8 = 12.5 in too tall, 100/16 fits)
    const s = printScale(64 * ft, 106 * ft, 'ft');
    expect(s.label).toBe('1 in = 16 ft');
    expect(s.h).toBeLessThanOrEqual(8.4);
    expect(printScale(40 * ft, 50 * ft, 'ft').label).toBe('1 in = 8 ft');
    expect(printScale(20, 30, 'm').label).toBe('1:200');
  });
  it('gives drift size rounded to whole feet and bulb spot spacing', () => {
    expect(sizeText([9.1 * 0.3048, 2.8 * 0.3048], 'ft')).toBe('9 ft × 3 ft');
    expect(sizeText(undefined, 'ft')).toBe('');
    expect(
      typicalGap([
        [0, 0],
        [1, 0],
        [3, 0],
      ]),
    ).toBe(1);
    expect(typicalGap([[0, 0]])).toBe(0);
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
