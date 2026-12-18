import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const web = join(import.meta.dirname, '..');

describe('Showa pastel theme', () => {
  it('every token pair passes WCAG AA (docs/design/THEME.md)', () => {
    const out = execFileSync(process.execPath, [join(web, 'scripts/theme-contrast.mjs')], {
      encoding: 'utf8',
    });
    expect(out).not.toMatch(/FAIL/);
    expect(out).toMatch(/(\d+)\/\1 pairs pass/);
  });

  it('fonts are self-hosted: no font CDN in the app', () => {
    const css = readFileSync(join(web, 'src/fonts/fonts.css'), 'utf8');
    const html = readFileSync(join(web, 'index.html'), 'utf8');
    expect(css + html).not.toMatch(/fonts\.(googleapis|gstatic)\.com/);
    expect(css).toMatch(/font-family: 'Xanh Mono'/);
    expect(css).toMatch(/font-family: 'Schibsted Grotesk'/);
    const files = [...css.matchAll(/url\('\.\/([^']+\.woff2)'\)/g)].map((match) => match[1]!);
    for (const subset of ['latin', 'latin-ext']) {
      expect(files).toContain(`schibsted-grotesk-${subset}.woff2`);
      expect(files).toContain(`schibsted-grotesk-${subset}-italic.woff2`);
    }
    const bytes = files.reduce(
      (sum, file) => sum + readFileSync(join(web, 'src/fonts', file)).length,
      0,
    );
    expect(bytes).toBeLessThanOrEqual(150_000);
  });
});
