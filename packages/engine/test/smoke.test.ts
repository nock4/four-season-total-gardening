import { describe, expect, it } from 'vitest';
import { PACKAGE } from '../src/index';

describe('@fstg/engine', () => {
  it('loads', () => {
    expect(PACKAGE).toBe('@fstg/engine');
  });
});
