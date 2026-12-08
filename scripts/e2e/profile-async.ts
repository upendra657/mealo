/** Regression: a profile switch must not retarget an operation already in flight. */
import { query } from '../../src/db/client';
import { activeProfile, setActiveProfileId } from '../../src/lib/active-profile';
import { createProfile } from '../../src/profiles/store';
import { scopedDb } from '../../src/db/scope';
import { collectExport } from '../../src/domain/export';
import { collectFacts, refreshCurrentState } from '../../src/domain/state';
import { addMedication } from '../../src/domain/medications';
import { logSymptom } from '../../src/domain/symptoms';
import { saveTargets } from '../../src/domain/targets';
import { appendMessage, buildContext, clearThread, loadThread, maybeSummarise } from '../../src/llm/conversation';
import { keepWeek, keptWeek } from '../../src/domain/week';

export async function profileAsync(check: (name: string, ok: boolean, detail?: string) => void) {
  const original = activeProfile();
  const fetch0 = globalThis.fetch;
  const a = await createProfile('Async fixture A');
  const b = await createProfile('Async fixture B');
  try {
    setActiveProfileId(a);
    await addMedication({ name: 'Fixture A tablet', dose_text: null, schedule: null, notes: null });
    await logSymptom('Fixture A symptom');
    await saveTargets({ energy_kcal: 2100 });
    const db = scopedDb('nutritionist');
    const meal = await db.insert('meals', { eaten_at: Date.now(), meal_type: 'lunch', deleted_at: null });
    await db.insert('meal_items', { meal_id: meal, label: 'Fixture A meal', source: 'direct', energy_kcal: 123, deleted_at: null });
    for (let i = 0; i < 12; i++) await appendMessage('doctor', i % 2 ? 'assistant' : 'user', `Fixture A turn ${i}`);

    setActiveProfileId(b);
    await logSymptom('Fixture B symptom');
    await saveTargets({ energy_kcal: 1800 });
    await appendMessage('doctor', 'user', 'Fixture B question');
    const bThread = JSON.stringify(await loadThread('doctor'));
    const bWeek = { lead: 'Fixture B week', better: [], workOn: [], removed: 0 };
    await keepWeek('2026-11-01', bWeek, 'B');

    setActiveProfileId(a);
    const pendingExport = collectExport('full', 7);
    const pendingContext = buildContext({ agent: 'doctor', systemPrompt: 'Fixture', stateSlice: null, userMessage: 'Fixture A question' });
    setActiveProfileId(b);
    const exported = await pendingExport;
    const context = JSON.stringify(await pendingContext);
    check('async export keeps originating meals and their items', exported.meals.some(m => m.items.some(i => i.name === 'Fixture A meal' && i.energy_kcal === 123)));
    check('async export keeps originating medicine details', exported.medicines.some(m => m.name === 'Fixture A tablet'));
    check('async export keeps originating targets and symptoms', exported.targets.energy_kcal === 2100 && exported.symptoms.some(s => s.text === 'Fixture A symptom') && !exported.symptoms.some(s => s.text === 'Fixture B symptom'));
    check('context reads originating thread after summary await', context.includes('Fixture A turn') && !context.includes('Fixture B question'));

    const owned = await collectExport('full', 7, new Date(), a);
    check('delayed tool read explicitly selects its originating profile', owned.targets.energy_kcal === 2100 && owned.medicines.some(m => m.name === 'Fixture A tablet'));
    const facts = await collectFacts(a);
    check('delayed facts read stays with originating profile', facts.openSymptoms.some(s => s.words === 'Fixture A symptom') && !facts.openSymptoms.some(s => s.words === 'Fixture B symptom'));
    const state = await refreshCurrentState(a);
    check('delayed current-state refresh writes originating row', state.id === a && !!state.summary?.includes('Fixture A symptom') && !state.summary?.includes('Fixture B symptom'));
    await appendMessage('doctor', 'assistant', 'Fixture A delayed answer', a);
    check('delayed answer leaves active profile thread untouched', JSON.stringify(await loadThread('doctor')) === bThread);
    check('delayed answer is retained in originating thread', (await loadThread('doctor', 50, a)).some(m => m.content === 'Fixture A delayed answer'));

    let release!: () => void;
    let called!: () => void;
    const reached = new Promise<void>(r => { called = r; });
    const blocked = new Promise<void>(r => { release = r; });
    globalThis.fetch = async () => {
      called();
      await blocked;
      return new Response(JSON.stringify({ choices: [{ message: { content: 'Fixture A summary' } }] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    };
    setActiveProfileId(a);
    const summarising = maybeSummarise('doctor', { provider: 'custom', baseUrl: 'https://fixture.invalid/v1', model: 'fixture', apiKey: '' });
    await reached;
    setActiveProfileId(b);
    release();
    await summarising;
    const summaries = await query<{ id: string; summary: string }>('SELECT id, summary FROM conversation_summaries WHERE id IN (?, ?)', [`${a}:doctor`, `${b}:doctor`]);
    check('in-flight summary stays with originating profile', summaries.some(s => s.id === `${a}:doctor` && s.summary === 'Fixture A summary'));
    check('in-flight summary never writes active profile', !summaries.some(s => s.id === `${b}:doctor`));

    await keepWeek('2026-11-01', { ...bWeek, lead: 'Fixture A week' }, 'A', a);
    check('delayed weekly text leaves active profile cache untouched', (await keptWeek('2026-11-01'))?.lead === 'Fixture B week');
    check('delayed weekly text is kept for originating profile', (await keptWeek('2026-11-01', a))?.lead === 'Fixture A week');
    await scopedDb('doctor').insert('conversation_summaries', { id: `${b}:doctor`, summary: 'Fixture B summary', upto_msg_id: null });
    setActiveProfileId(a);
    const clearing = clearThread('doctor');
    setActiveProfileId(b);
    await clearing;
    check('clear thread keeps active profile messages', JSON.stringify(await loadThread('doctor')) === bThread);
    check('clear thread preserves other profile summary', (await query<{ summary: string }>('SELECT summary FROM conversation_summaries WHERE id = ?', [`${b}:doctor`]))[0]?.summary === 'Fixture B summary');
    check('clear thread removes originating summary despite switch', !(await query('SELECT id FROM conversation_summaries WHERE id = ?', [`${a}:doctor`])).length);
  } finally {
    globalThis.fetch = fetch0;
    setActiveProfileId(original);
  }
}
