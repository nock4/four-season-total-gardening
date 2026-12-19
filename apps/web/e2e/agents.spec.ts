import { test, expect } from '@playwright/test';

test('agent references are static files, not the app shell', async ({ request }) => {
  for (const [path, needle] of Object.entries({
    'llms.txt': 'https://four-seasons-total-gardening.pages.dev/agents/commands.md',
    'llms-full.txt': '# Units and coordinates',
    'AGENTS.md': '# AGENTS.md',
    'agents/commands.md': '## placePlant',
    'schemas/command.schema.json': 'placePlant',
    'schemas/project.schema.json': 'planting',
    'schemas/species.schema.json': 'scientificName',
    'data/us-mi-se/plants.json': 'Toxicity not checked yet',
    'data/us-mi-se/objects.json': 'birdbath',
  })) {
    const response = await request.get('/' + path);
    expect(response.status(), path).toBe(200);
    expect(response.headers()['content-type'], path).toMatch(
      path.endsWith('.json') ? /^application\/json/ : /^text\/plain;\s*charset=utf-8/i,
    );
    const body = await response.text();
    expect(body, path).toContain(needle);
    expect(body).not.toMatch(/<!doctype html/i);
    if (path.endsWith('.json')) expect(JSON.parse(body)).toBeTruthy();
  }
});
