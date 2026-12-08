/** Exercise the real chat component across the shell's keyed profile remount. */
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { Doctor } from '../../src/ui/Doctor';
import { activeProfile, setActiveProfileId } from '../../src/lib/active-profile';
import { createProfile } from '../../src/profiles/store';
import { logSymptom } from '../../src/domain/symptoms';
import { loadSettings, saveSettings } from '../../src/settings/store';
import { loadThread } from '../../src/llm/conversation';

async function until(test: () => boolean | Promise<boolean>) {
  const end = Date.now() + 10_000;
  while (!(await test())) {
    if (Date.now() > end) throw new Error('Timed out waiting for profile-switch chat regression');
    await new Promise(r => setTimeout(r, 20));
  }
}

export async function profileChat(check: (name: string, ok: boolean) => void) {
  const original = activeProfile();
  const settings = await loadSettings();
  const fetch0 = globalThis.fetch;
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  let release!: () => void;
  const blocked = new Promise<void>(r => { release = r; });
  let requests = 0;
  let toolPayload = '';
  try {
    const a = await createProfile('Chat fixture A');
    const b = await createProfile('Chat fixture B');
    setActiveProfileId(a);
    await logSymptom('apricot fixture symptom');
    setActiveProfileId(b);
    await logSymptom('blueberry fixture symptom');
    setActiveProfileId(a);
    await saveSettings({ ...settings, provider: 'ollama', baseUrl: 'https://fixture.invalid/v1', model: 'fixture', apiKey: '' });
    globalThis.fetch = async (url, init) => {
      if (!String(url).startsWith('https://fixture.invalid/')) throw new Error('Unexpected network request in chat regression');
      requests++;
      if (requests === 1) {
        await blocked;
        return new Response(JSON.stringify({ choices: [{ message: { content: '', tool_calls: [{ id: 'fixture-call', type: 'function', function: { name: 'symptom_log', arguments: '{"days":7}' } }] } }] }));
      }
      toolPayload = String(init?.body);
      return new Response(JSON.stringify({ choices: [{ message: { content: 'Your recorded symptoms are available.' } }] }));
    };
    const render = (id: string) => flushSync(() => root.render(<Doctor key={id} go={() => {}} setDayStart={() => {}} />));
    render(a);
    // The heading appears only after the stored thread finishes loading.
    await until(() => host.textContent?.includes('What this is not') ?? false);
    const input = host.querySelector('textarea')!;
    flushSync(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(input, 'What have I recorded recently?');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    (host.querySelector('[aria-label="Send"]') as HTMLButtonElement).click();
    await until(() => requests === 1);
    setActiveProfileId(b);
    render(b);
    release();
    await until(async () => (await loadThread('doctor', 50, a)).some(m => m.role === 'assistant'));
    check('chat component keeps delayed tool lookup on originating profile', toolPayload.includes('apricot fixture symptom') && !toolPayload.includes('blueberry fixture symptom'));
    check('chat component saves delayed answer to originating profile', (await loadThread('doctor', 50, a)).some(m => m.content === 'Your recorded symptoms are available.'));
    check('chat component leaves new profile thread empty', (await loadThread('doctor', 50, b)).length === 0);
    check('chat component never renders old answer under new profile', !host.textContent?.includes('Your recorded symptoms are available.'));
  } finally {
    release();
    root.unmount();
    host.remove();
    globalThis.fetch = fetch0;
    setActiveProfileId(original);
    await saveSettings(settings);
  }
}
