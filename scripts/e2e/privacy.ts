import { activeProfile, setActiveProfileId } from '../../src/lib/active-profile';
import { createProfile, renameProfile } from '../../src/profiles/store';
import { chat } from '../../src/llm/adapter';
import { insightMessages } from '../../src/safety/insights';
import { weekMessages } from '../../src/safety/weekly';
import { collectExport } from '../../src/domain/export';
import { readWeek, latestWeek, weekData } from '../../src/domain/week';
import { isoOf } from '../../src/domain/doses';
import { logSymptom } from '../../src/domain/symptoms';
import { appendMessage, maybeSummarise } from '../../src/llm/conversation';

export async function privacy(check: (name: string, ok: boolean) => void) {
  const original = activeProfile();
  const fetch0 = globalThis.fetch;
  let sent = '';
  const cfg = { provider: 'ollama', baseUrl: 'https://fixture.invalid/v1', model: 'fixture', apiKey: '' };
  try {
    setActiveProfileId(await createProfile('PrivacyQuasar'));
    globalThis.fetch = async (_url, init) => {
      sent = String(init?.body);
      return new Response(JSON.stringify({ choices: [{ message: { content: 'Synthetic summary' } }] }));
    };
    await logSymptom('PrivacyQuasar felt tired');
    await chat(cfg, { messages: insightMessages(await collectExport('full', 7)) });
    check('report outbound payload redacts profile name inside symptom text', !sent.includes('PrivacyQuasar') && sent.includes('[name]'));
    check('local message provenance never reaches provider', !sent.includes('appGenerated'));
    const w = await readWeek(latestWeek(isoOf(new Date())));
    check('weekly data uses app-generated provenance', weekMessages(weekData(w.cur, w.prev))[1].appGenerated === true);
    for (let i = 0; i < 12; i++) await appendMessage('doctor', i % 2 ? 'assistant' : 'user', `PrivacyQuasar record ${i}`);
    await maybeSummarise('doctor', cfg);
    check('background summary scrubs names from copied conversation records', !sent.includes('PrivacyQuasar') && sent.includes('[name]'));
    await chat(cfg, { messages: [{ role: 'user', content: 'PrivacyQuasar is what I typed' }] });
    check('explicitly typed question keeps its chosen name', sent.includes('PrivacyQuasar is what I typed'));
    const fresh = await createProfile('LaterNebula');
    await chat(cfg, { messages: [{ role: 'system', content: `LaterNebula ${fresh}` }] });
    check('new profile name and id are scrubbed without reloading', !sent.includes('LaterNebula') && !sent.includes(fresh));
    await renameProfile(fresh, 'Ram');
    await chat(cfg, { messages: [{ role: 'system', content: 'RAM ate ramen; Ram rested.' }] });
    check('renamed profile is scrubbed case-insensitively without mangling dishes', sent.includes('[name] ate ramen; [name] rested.'));
    await renameProfile(fresh, 'Li');
    await chat(cfg, { messages: [{ role: 'system', content: 'Li likes lime.' }] });
    check('short real names are scrubbed at word boundaries', sent.includes('[name] likes lime.'));

  } finally {
    globalThis.fetch = fetch0;
    setActiveProfileId(original);
  }
}
