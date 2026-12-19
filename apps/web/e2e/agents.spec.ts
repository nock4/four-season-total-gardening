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

import { statSync, writeFileSync, readFileSync } from 'node:fs';

test('save instructions once, then copy and apply a short request', async ({
  page,
  context,
}, info) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/');
  await page.getByRole('button', { name: /Explore the demo yard/ }).click();
  await page.getByRole('tab', { name: /Ask AI/ }).click();
  const setup = page.locator('.ai-setup');
  const select = setup.getByRole('combobox');
  await expect(select).toBeHidden();
  await page.getByText('Set up your AI once', { exact: true }).click();
  for (const [i, label] of [
    'Claude Project instructions',
    'Gem instructions',
    'ChatGPT Project instructions',
  ].entries()) {
    await select.selectOption(String((i + 1) % 3));
    await expect(setup).toContainText(label);
  }
  const dir = process.env.AGENT_SHOTS;
  const shot = async (name: string) => {
    if (dir)
      await page.screenshot({
        path: `${dir}/shots/${info.project.name}-${name}.png`,
        scale: 'css',
      });
  };
  await setup.evaluate((el) => el.scrollIntoView({ block: 'start' }));
  await shot('setup');
  await setup.getByRole('button', { name: 'Copy instructions', exact: true }).click();
  await expect(setup.getByRole('status')).toHaveText('Instructions copied');
  const clipboard = () => page.evaluate(() => navigator.clipboard.readText());
  const instructions = await clipboard();
  expect(instructions).toContain('placePlant');
  for (const file of ['plants.json', 'instructions.txt']) {
    const download = page.waitForEvent('download');
    await setup
      .getByRole('button', {
        name: file === 'plants.json' ? 'Download plants.json' : 'Download instructions',
        exact: true,
      })
      .click();
    const result = await download;
    expect(result.suggestedFilename()).toBe(file);
    expect(statSync(await result.path()).size).toBeGreaterThan(1024);
  }
  await setup.locator('summary').click();
  await page.getByRole('button', { name: 'Add a bird bath and a bench' }).click();
  const long = await page.getByTestId('ai-brief').inputValue();
  await page.getByLabel('My AI is already set up').check();
  await page.getByRole('button', { name: 'Copy my request' }).click();
  await expect(page.locator('.ai-copied').first()).toBeVisible();
  const request = await clipboard();
  expect(request).toContain('MY REQUEST: Add a bird bath');
  expect(request).not.toMatch(/COMMAND SHAPES|SPECIES/);
  await page.locator('.ai-brief summary').click();
  await page.locator('.ai-short').evaluate((el) => el.scrollIntoView({ block: 'start' }));
  await shot('short');
  const revision = /PROJECT \(revision (r\w+)\)/.exec(request)![1];
  if (dir) {
    writeFileSync(`${dir}/prompt`, instructions + '\n\n' + request);
    console.log({
      revision,
      instructions: instructions.length,
      long: long.length,
      short: request.length,
    });
  }
  const reply = process.env.AGENT_REPLY
    ? readFileSync(process.env.AGENT_REPLY, 'utf8')
    : JSON.stringify({
        revision,
        commands: [
          {
            type: 'placeObject',
            object: { id: 'test-seat', typeId: 'bench', at: [2, 2], rotation: 0 },
          },
        ],
      });
  await page.getByLabel('Paste the AI reply').fill(reply);
  await page.getByRole('button', { name: 'Check the changes' }).click();
  const card = page.getByRole('region', { name: 'AI changes preview' }).first();
  await expect(card).toBeVisible();
  await page.getByRole('button', { name: 'Apply changes' }).first().click();
  await expect(card).toBeHidden();
});
