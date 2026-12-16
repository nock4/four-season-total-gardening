import { describe, expect, it } from 'vitest';
import { PACKAGE } from '../src/index';

describe('@fstg/render3d', () => {
  it('loads', () => {
    expect(PACKAGE).toBe('@fstg/render3d');
  });
});
