import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Plugin } from 'vite';
import { check, Command } from '@fstg/schemas';
import { species, starters, styles } from '@fstg/region-us-mi-se';
import { AI_COMMANDS, COMMAND_SHAPES, MAX_AI_COMMANDS } from './src/core/ai';
import { plantFile, objectFile } from './src/core/agentCatalog';

const read = (path: string) => readFileSync(resolve(import.meta.dirname, '../..', path), 'utf8');
const base = 'https://four-seasons-total-gardening.pages.dev';

function commands() {
  // Fill the same templates the app gives chat users. Fail the build on schema drift.
  const examples = COMMAND_SHAPES.split('\n');
  const entries = AI_COMMANDS.map((type) => {
    const schema = Command.anyOf.find((c) => c.properties.type.const === type)!;
    const example = examples
      .find((line) => line.startsWith(`{"type":"${type}"`))!
      .replaceAll('<species id>', species[0]!.id)
      .replace('<style id>', styles[0]!.id)
      .replace('<starter plan id>', starters[0]!.id)
      .replace('<object type>', 'bench')
      .replace('<short note>', 'Water here')
      .replace('<new id>', 'new-1')
      .replace(/<[^>]+>/g, 'item-1')
      .replace('[dx,dy]', '[1,0]')
      .replace('[x,y]', '[1,1]')
      .replace('[x,y]', '[4,1]')
      .replace('[x,y]', '[4,4]')
      .replace('[x,y]', '[1,4]');
    const errors = check(Command, JSON.parse(example));
    if (errors.length) throw Error(`Bad example: ${example} ${JSON.stringify(errors)}`);
    return `## ${type}\n\n${schema.description}\n\nFields: ${Object.keys(schema.properties).join(', ')}.\n\n\`\`\`json\n${example}\n\`\`\``;
  });
  return `# Allowed garden commands\n\nUse up to ${MAX_AI_COMMANDS} commands. Replace sample ids and positions with ones for the current plan. Use metres, x east and y south. The full schema also covers edits reserved for people.\n\n${entries.join('\n\n')}\n`;
}

export function agentDocs(): Plugin {
  return {
    name: 'fstg-agent-docs',
    configurePreviewServer(server) {
      server.middlewares.use((req, res, next) => {
        if (/^\/(agents\/commands\.md|AGENTS\.md|llms(-full)?\.txt)(\?|$)/.test(req.url ?? ''))
          res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        next();
      });
    },
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: 'agents/index.html',
        source: `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Garden tools for browser agents</title><main><h1>Garden tools for browser agents</h1><p>Open a garden in <a href="/">the planner</a>. Use WebMCP or inspect window.fstgAgent.tools in that tab.</p><p>Example: <code>await window.fstgAgent.callTool('get_plan_summary', {})</code></p><p>Read get_allowed_commands before propose_changes. Let the gardener choose Apply or Reject. Never click for them.</p><a href="/llms-full.txt">Tool guide</a> · <a href="/agents/commands.md">Allowed edits</a></main></html>`,
      });
      const files: Record<string, string> = {
        'AGENTS.md': read('AGENTS.md'),
        'agents/commands.md': commands(),
        'data/us-mi-se/plants.json': plantFile(),
        'data/us-mi-se/objects.json': objectFile(),
      };
      for (const key of ['command', 'species', 'project'])
        files[`schemas/${key}.schema.json`] = read(`packages/schemas/json/${key}.schema.json`);
      files['llms-full.txt'] = [
        read('docs/ai.md'),
        files['agents/commands.md'],
        read('docs/units.md'),
      ].join('\n');
      files['llms.txt'] =
        read('llms.txt').split('## Docs')[0] +
        `## Reply format\n\nReturn one JSON object: {"revision":"<from request>","note":"One sentence.","commands":[]}. Only use commands in the guide. The gardener previews and approves edits.\n\n## Docs\n\n` +
        Object.keys(files)
          .map((path) => `- [${path}](${base}/${path})`)
          .join('\n') +
        '\n';
      files['_headers'] = Object.keys(files)
        .map(
          (path) =>
            `/${path}\n  Content-Type: ${path.endsWith('.json') ? 'application/json' : 'text/plain; charset=utf-8'}\n`,
        )
        .join('\n');
      for (const [fileName, source] of Object.entries(files))
        this.emitFile({ type: 'asset', fileName, source });
    },
  };
}
