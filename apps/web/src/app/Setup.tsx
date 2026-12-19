import { useState } from 'preact/hooks';
import { objects, starters, styles } from '@fstg/region-us-mi-se';
import { setupInstructions } from '../core/ai';
import { plantFile } from '../core/agentCatalog';
import { copyText, downloadText } from './download';

const choices = [
  {
    name: 'ChatGPT',
    label: 'Custom GPT or Project instructions',
    link: 'https://chatgpt.com/',
    action: 'Start a ChatGPT Project',
    extra: (
      <>
        Projects work on the free plan. Creating a{' '}
        <a href="https://chatgpt.com/gpts/editor" target="_blank" rel="noopener noreferrer">
          custom GPT
        </a>{' '}
        needs a paid plan.
      </>
    ),
  },
  {
    name: 'Claude',
    label: 'Claude Project instructions',
    link: 'https://claude.ai/projects',
    action: 'Create a Claude Project',
  },
  {
    name: 'Gemini',
    label: 'Gem instructions',
    link: 'https://gemini.google.com/gems/create',
    action: 'Create a Gemini Gem',
  },
];
const text = setupInstructions({ objectTypes: objects, styles, starters });
export function Setup() {
  const [choice, setChoice] = useState(0);
  const [status, setStatus] = useState('');
  const vendor = choices[choice]!;
  return (
    <details class="ai-setup small">
      <summary>Set up your AI once</summary>
      <p>
        Save the instructions and plant list so you can send shorter requests. These files leave out
        your plan.
      </p>
      <select
        aria-label="Choose your AI"
        value={choice}
        onChange={(e) => {
          setChoice(Number(e.currentTarget.value));
          setStatus('');
        }}
      >
        {choices.map((v, i) => (
          <option key={v.name} value={i}>
            {v.name}
          </option>
        ))}
      </select>
      <ol>
        <li>
          <a href={vendor.link} target="_blank" rel="noopener noreferrer">
            {vendor.action}
          </a>
          . {vendor.extra}
        </li>
        <li>
          Copy the <strong>{vendor.label}</strong> below and paste them into Instructions.
        </li>
        <li>
          Download plants.json, add it under{' '}
          {choice === 0 ? 'Project files or GPT Knowledge' : 'Knowledge'} and save.
        </li>
        <li>
          Tick “My AI is already set up” below your request. Use the same{' '}
          {vendor.name === 'Gemini' ? 'Gem' : choice === 0 ? 'Project or GPT' : 'Project'} each
          time.
        </li>
      </ol>
      <div class="ai-row">
        <button
          onClick={async () =>
            setStatus(
              (await copyText(text))
                ? 'Instructions copied'
                : 'Select the instructions below to copy them.',
            )
          }
        >
          Copy instructions
        </button>
        <button onClick={() => downloadText('plants.json', plantFile())}>
          Download plants.json
        </button>
        <button onClick={() => downloadText('instructions.txt', text, 'text/plain;charset=utf-8')}>
          Download instructions
        </button>
      </div>
      {status && <p role="status">{status}</p>}
      {status.startsWith('Select') && (
        <textarea aria-label="Instructions" readOnly value={text} rows={5} />
      )}
    </details>
  );
}
