import { describe, expect, it } from 'vitest';
import { PACKAGE } from '../src/index';

describe('@fstg/schemas', () => {
  it('loads', () => {
    expect(PACKAGE).toBe('@fstg/schemas');
  });
});
