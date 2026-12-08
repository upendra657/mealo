/**
 * Ask Mealo: the one AI chat.
 *
 * It was "Doctor" on screen until Oct 2026. The file, the component and the
 * agent id keep the old word (see the map in db/scope.ts); nothing a person
 * reads does.
 *
 * Two things make this different from a chat box with a medical system prompt:
 *
 *   1. Red-flag triage runs in plain code before any model call. Emergencies
 *      are routed by a regex that cannot be talked out of its judgement.
 *
 *   2. What crosses the network is a de-identified slice assembled from the
 *      local record — no name, no identifiers — plus a rolling summary
 *      rather than the full history. A logged symptom does travel in the
 *      person's own words, beside its label, with phone numbers and email
 *      addresses taken out (domain/state.ts says why).
 *
 * The screen is a notebook, not a messenger: each question is an entry, and
 * what the model wrote under it is marked AI. No bubbles and no avatar, on
 * purpose. This is a tool for reading your own records, and the look of a
 * conversation with someone invites using it as company or as a clinician.
 */

import { ArrowUp, Bubble, Chevron, Eye } from './bits';
import type { Screen } from '../App';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  appendMessage,
  buildContext,
  clearThread,
  loadThread,
  maybeSummarise,
} from '../llm/conversation';
import { activeProfile } from '../lib/active-profile';
import { chat } from '../llm/adapter';
import { LlmError } from '../llm/types';
import { isConfigured, loadSettings, type Settings } from '../settings/store';
import { triage } from '../safety/redflags';
import { emptyRecordStop, gate, STOPS, type Stop } from '../safety/gates';
import { weightsSince } from '../domain/weight';
import { filterDoses } from '../safety/dosefilter';
import {
  answerBlocks,
  canElaborate,
  ELABORATE,
  entriesFrom,
  entryTime,
  doseStatement,
  figuresFor,
  figuresNote,
  mealStatement,
  NOTHING_LOGGED,
  PILLS,
  TRY_ASKING,
  type Entry,
  type Figures,
  type Pill,
  type Span,
} from '../domain/chat';
import { belowFloor, countFromToday, planRequest, type PlanAsk } from '../domain/mealplan';
import { loadTargets } from '../domain/targets';
import { collectFacts, refreshCurrentState, renderSlice } from '../domain/state';
import { suggestLabel } from '../domain/symptomlabels';
import { logSymptom, openSymptoms, resolveSymptom, type Symptom } from '../domain/symptoms';
import { readMedsDay } from '../domain/medications';
import { DosesFlow, MealFlow, PlanFlow, SymptomFlow } from './AskPills';
import { SYSTEM_PROMPT } from '../llm/askprompt';
import { SymptomHistory } from './SymptomHistory';
import { DEFAULT_DAYS, reportRequest, type Scope } from '../domain/export';
import { FileIcon, ReportCard, ReportSheet, type Audience, type Report } from './ReportSheet';
import { wantsAiFile } from '../domain/report';
import { collectExport, type ExportInput } from '../domain/export';
import { pairsOf, runTool, toolLabel, TOOLS, type OpenReport, type ProposedCard } from '../domain/tools';
import { chatWithTools } from '../llm/toolloop';
import { checkNumbers, numbersIn, numbersOf, removedNote } from '../safety/numbers';
import { checkClaims, dishesIn, NOT_SAVED } from '../safety/claims';
import { draftFromText } from '../domain/meals';
import { isoOf } from '../domain/doses';
import { latestWeek, markWeekShown, readWeek, weekLabel, weekShown } from '../domain/week';
import { WeekEntry, WeekSheet } from './WeekView';
import { buildWorking, showsWorking, type Working } from '../domain/working';
import { WorkingCard } from './Working';

/**
 * One use of a pill, in the thread beside the questions. Held in this
 * screen's state only: see AskPills.tsx for why it is not stored.
 */
type FlowItem = {
  kind: 'flow';
  pill: Pill;
  id: number;
  at: number;
  said: string | null;
  savedId: string | null;
};
/**
 * A day being planned. Its own kind, not a pill's card: no pill opens it and
 * the bar never waits on it.
 */
type PlanItem = { kind: 'plan'; id: number; at: number; said: string; ask: PlanAsk };
/** A report made this visit. Session-only, like the pill cards. */
type ReportItem = { kind: 'report'; id: number; at: number; report: Report };
/**
 * The app's own figures for a question, drawn between it and the answer.
 * This visit only, like the cards: worked out from the record as it stood
 * when the question was asked, and a table rebuilt on a later day under an
 * old question would show that later day's numbers.
 */
type FiguresItem = { kind: 'figures'; id: number; figures: Figures };
/** A line from the app about what it did for an answer. This visit only. */
type NoteItem = { kind: 'note'; id: number; text: string };
/**
 * A week, put in the thread once when it ends (WeekView.tsx). This visit
 * only, like a report: the week is always one tap away under "Your week".
 */
type WeekItem = { kind: 'week'; id: number; at: number; start: string; weeks?: Awaited<ReturnType<typeof readWeek>> };
/**
 * An answer given this visit carries its working (domain/working.ts). One
 * read back from the stored thread does not: the lookups were never stored,
 * and a working rebuilt today would be today's record under an old answer.
 */
type AnswerItem = Extract<Entry, { kind: 'answer' }> & { working?: Working };
type Item = Exclude<Entry, { kind: 'answer' }> | AnswerItem | FlowItem | PlanItem | ReportItem | FiguresItem | NoteItem | WeekItem;

const daysBack = (days: number) => Date.now() - days * 86_400_000;

const spans = (ss: Span[]) => ss.map((s, i) => (s.bold ? <strong key={i}>{s.text}</strong> : s.text));

/** A model's words, with the little Markdown it wrote drawn rather than shown. */
function Answer({ text }: { text: string }) {
  return (
    <>
      {answerBlocks(text).map((b, i) =>
        b.kind === 'p' ? (
          <p key={i} className="am-a">
            {spans(b.spans)}
          </p>
        ) : (
          <ul key={i} className="am-ul">
            {b.items.map((it, n) => (
              <li key={n} data-depth={it.depth || undefined} data-num={it.marker ? '1' : undefined}>
                {it.marker && <span className="am-ul-n">{it.marker}</span>}
                <span>{spans(it.spans)}</span>
              </li>
            ))}
          </ul>
        ),
      )}
    </>
  );
}

export function Doctor({
  go,
  setDayStart,
  openWeek,
  onWeekOpened,
}: {
  go: (s: Screen) => void;
  /** Opened from the Sunday reminder: put the latest week in the thread even if it was shown before. */
  openWeek?: boolean;
  onWeekOpened?: () => void;
  /** Which day Track meals opens on: a plan's "View" goes to its own day. */
  setDayStart: (dayStart: number | null) => void;
}) {
  // App keys the shell by profile: keep this owner even after the screen unmounts.
  const [profileId] = useState(activeProfile);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [thread, setThread] = useState<Item[]>([]);
  /** The pill whose question the bar is answering, if any. */
  const [awaiting, setAwaiting] = useState<number | null>(null);
  const [history, setHistory] = useState(false);
  /** Show working, switched on in Dev. Off unless it was. */
  const [working, setWorking] = useState(false);
  /** "Your week": closed, or open this many weeks back from the latest. */
  const [weekSheet, setWeekSheet] = useState<{ open: boolean; back: number }>({ open: false, back: 0 });
  /** Whether "Tick my doses" has anything to offer right now. */
  const [dueNow, setDueNow] = useState(false);
  /** The report sheet: closed, or open on these settings. */
  const [sheet, setSheet] = useState<{ open: boolean; scope: Scope; days: number; aud: Audience }>({
    open: false,
    scope: 'full',
    days: DEFAULT_DAYS,
    aud: 'human',
  });
  const nextId = useRef(1);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const threadRef = useRef<HTMLDivElement>(null);
  /** The stored thread has been read. Until then "empty" is not yet known. */
  const [loaded, setLoaded] = useState(false);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ title: string; detail?: string } | null>(null);
  const [slice, setSlice] = useState<string>('');
  const [symptoms, setSymptoms] = useState<Symptom[]>([]);
  const [showSlice, setShowSlice] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);

  const refresh = useCallback(async () => {
    const facts = await collectFacts(profileId);
    setSlice(renderSlice(facts));
    setSymptoms(await openSymptoms(profileId));
    const plan = await readMedsDay(undefined, undefined, profileId);
    setDueNow(plan.groups.some((g) => g.doses.some((p) => p.state === 'due')));
    await refreshCurrentState(profileId);
  }, [profileId]);

  useEffect(() => {
    void loadSettings().then(setSettings);
    void showsWorking().then(setWorking);
    void (async () => {
      setThread(entriesFrom(await loadThread('doctor', 50, profileId)));
      setLoaded(true);
      await refresh();
    })();
  }, [refresh, profileId]);

  // The week that has just ended, once: on the first opening after it ends,
  // or whenever the Sunday reminder is what opened the app. A week with
  // nothing logged in it is not put in the thread at all; for someone in
  // their first week that would push "What this is not" off the page for a
  // card saying nothing happened.
  useEffect(() => {
    if (!loaded) return;
    let live = true;
    void (async () => {
      const start = latestWeek(isoOf(new Date()));
      if (!openWeek && (await weekShown(profileId)) === start) return;
      onWeekOpened?.();
      const weeks = await readWeek(start, undefined, profileId).catch(() => null);
      if (!live || !weeks) return;
      await markWeekShown(start, profileId);
      if (!weeks.cur.any) return;
      setThread((t) => (t.some((x) => x.kind === 'week' && x.start === start) ? t : [...t, { kind: 'week', id: nextId.current++, at: Date.now(), start, weeks }]));
    })();
    return () => {
      live = false;
    };
  }, [loaded, openWeek, onWeekOpened, profileId]);

  /** "Ask about this week": the bar starts the question, the person finishes it. */
  const askAboutWeek = (start: string) => {
    setInput(`About the week ${weekLabel(start)}: `);
    inputRef.current?.focus();
  };

  useEffect(() => {
    // Not on an empty thread: the first page should open at its top, with
    // the name and "What this is not" in view, not scrolled to the bar.
    if (thread.length === 0 && !busy) return;
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [thread, busy]);

  // A card grows after it is drawn: the meal is matched, the doses are read.
  // Watching the thread's height keeps the end in view without every card
  // having to say when it changed.
  useEffect(() => {
    const el = threadRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      if (el.querySelector('.am-entry, .am-q, .am-rcpt')) {
        endRef.current?.scrollIntoView({ block: 'end' });
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const ready = settings ? isConfigured(settings) : false;

  const patchFlow = (id: number, patch: Partial<FlowItem>) =>
    setThread((t) => t.map((x) => (x.kind === 'flow' && x.id === id ? { ...x, ...patch } : x)));

  const startPill = (pill: Pill) => {
    const id = nextId.current++;
    const typed = pill !== 'doses';
    setThread((t) => [
      // A question the person walked away from is dropped, not left hanging
      // above the one they actually chose.
      ...t.filter((x) => !(x.kind === 'flow' && x.id === awaiting)),
      { kind: 'flow', pill, id, at: Date.now(), said: null, savedId: null },
    ]);
    setAwaiting(typed ? id : null);
    if (typed) inputRef.current?.focus();
  };

  /** End the turn with a gate's words: shown, stored, and sent to no model. */
  const stopWith = async (text: string, s: Stop) => {
    setThread((t) => [
      ...t,
      { kind: 'asked', text, at: Date.now() },
      { kind: 'stop', text: s.message, title: s.title, at: Date.now() },
    ]);
    await appendMessage('doctor', 'user', text, profileId);
    await appendMessage('doctor', 'assistant', s.message, profileId);
  };

  const send = async (typed = input) => {
    const text = typed.trim();
    if (!text || !settings || busy) return;
    setInput('');
    setError(null);

    // The bar is answering a pill's question: the words go to its card, and
    // to no model. A symptom still passes the red flags first, and an
    // emergency is saved here, in the tap, before its card is drawn.
    const flow = thread.find((x): x is FlowItem => x.kind === 'flow' && x.id === awaiting);
    if (flow) {
      setAwaiting(null);
      const urgent = flow.pill === 'symptom' && triage(text).triggered;
      const savedId = urgent ? await logSymptom(text, { label: suggestLabel(text) ?? undefined }) : null;
      patchFlow(flow.id, { said: text, savedId });
      if (urgent) void refresh();
      return;
    }

    // R1: this runs before anything else, and can end the turn on its own.
    const flagged = triage(text);
    if (flagged.triggered) {
      setThread((t) => [
        ...t,
        { kind: 'asked', text, at: Date.now() },
        { kind: 'stop', text: flagged.message, at: Date.now() },
      ]);
      await appendMessage('doctor', 'user', text, profileId);
      await appendMessage('doctor', 'assistant', flagged.message, profileId);
      return;
    }

    // R7 and the gates beside it: disordered eating and extreme goals, a
    // change to a medicine, a diagnosis. Like the red flags, each ends the
    // turn here, in code, and reaches someone who never set up a provider.
    const gated = gate(text, {
      calorieTarget: (await loadTargets(profileId)).energy_kcal,
      // Seven weeks back: the weight signal compares readings four to six
      // weeks apart, and needs the older one.
      weights: (await weightsSince(daysBack(49), profileId)).map((w) => ({ at: w.measured_at, kg: w.kg })),
    });
    if (gated) {
      await stopWith(text, gated);
      return;
    }

    // Said, not asked. "I just had 2 roti and dal" and "I took my morning
    // medicines" open their card here, in code, with no model: a model given
    // the first sentence once answered that the meal was logged when it was
    // not. The meal card only opens when the food table has a dish for the
    // words; "I had a headache" has the same shape and becomes a symptom
    // card instead.
    let unlogged = false;
    const ate = mealStatement(text);
    const card = (pill: Pill, said: string | null, what: string) =>
      setThread((t) => [
        ...t,
        { kind: 'note', id: nextId.current++, text: `Read by the app as ${what} \u00b7 not sent to any AI` },
        { kind: 'flow', pill, id: nextId.current++, at: Date.now(), said, savedId: null },
      ]);
    if (ate) {
      if ((await draftFromText(ate)).some((d) => d.food !== null)) {
        card('meal', ate, 'a meal');
        return;
      }
      if (suggestLabel(text)) {
        card('symptom', text, 'a symptom');
        return;
      }
      // Food the table does not have. The model answers, and is told in so
      // many words that nothing was logged.
      unlogged = true;
    } else if (doseStatement(text) && dueNow) {
      card('doses', null, 'doses taken');
      return;
    }

    // A request to plan a day is read by code too, and built by code: the
    // card is put together from meals already logged, so it needs no
    // provider and no model can put a dish or an amount in it. It sits
    // after the gates on purpose. "Plan tomorrow at 600 kcal" is stopped
    // above and never reaches here.
    const toPlan = planRequest(text);
    if (toPlan) {
      // The gate's own stop, for the phrasings its patterns miss.
      if (belowFloor(toPlan)) {
        await stopWith(text, { gate: 'low-calories', ...STOPS['low-calories'] });
        return;
      }
      setThread((t) => [
        ...t,
        { kind: 'note', id: nextId.current++, text: 'Read by the app as a day to plan \u00b7 not sent to any AI' },
        { kind: 'plan', id: nextId.current++, at: Date.now(), said: text, ask: toPlan },
      ]);
      return;
    }

    // A request for a report is read by code and opens the sheet filled in.
    // After the red flags, before any model: making a file needs neither a
    // provider nor a request, and the person still sees the dates and
    // presses the button themselves.
    const wanted = reportRequest(text);
    if (wanted) {
      setSheet({ open: true, ...wanted, aud: wantsAiFile(text) ? 'ai' : 'human' });
      return;
    }

    // Past the red flags, nothing can be answered without a provider. The
    // check sits here and not above triage so that a stop still reaches
    // someone who never set one up.
    if (!ready) {
      setInput(text);
      return;
    }

    // Rebuild the slice now rather than trusting what was loaded on mount.
    // Logging a meal in another tab and coming back here must not leave
    // Ask Mealo answering from stale facts — which is exactly how it ends up
    // giving textbook advice about a dinner it cannot see.
    const freshFacts = await collectFacts(profileId);
    // With nothing tracked there is nothing to answer from, and an assistant
    // that answers anyway is a free stand-in doctor, which is what this is
    // built not to be.
    const empty = emptyRecordStop(
      freshFacts.nutrition7d.daysLogged > 0 ||
        freshFacts.mealsToday.length > 0 ||
        freshFacts.medications.length > 0 ||
        freshFacts.openSymptoms.length > 0 ||
        (await weightsSince(0, profileId)).length > 0,
    );
    if (empty) {
      await stopWith(text, empty);
      return;
    }

    setThread((t) => [...t, { kind: 'asked', text, at: Date.now() }]);
    setBusy(true);
    try {
      await appendMessage('doctor', 'user', text, profileId);
      const freshSlice = renderSlice(freshFacts);
      setSlice(freshSlice);
      // The figures go up before the model is asked, so they are on screen
      // while it works and are plainly not its doing.
      const targets = await loadTargets(profileId);
      const figures = figuresFor(text, freshFacts, targets);
      if (figures) setThread((t) => [...t, { kind: 'figures', id: nextId.current++, figures }]);
      const messages = await buildContext({
        agent: 'doctor',
        profileId,
        systemPrompt: SYSTEM_PROMPT,
        stateSlice: [freshSlice, figures && figuresNote(figures), unlogged && NOTHING_LOGGED].filter(Boolean).join('\n\n') || null,
        userMessage: text,
      });
      // Each period is read once per question, however many tools ask for it.
      const periods = new Map<number, Promise<ExportInput>>();
      const read = (days: number) => {
        if (!periods.has(days)) periods.set(days, collectExport('full', days, undefined, profileId));
        return periods.get(days)!;
      };
      let open: OpenReport | undefined;
      // Cards a tool asked for. Drawn after the answer, and only then: a card
      // above the words that explain it reads as something already done.
      const cards: ProposedCard[] = [];
      const loop = await chatWithTools((o) => chat(settings, o), {
        messages,
        tools: TOOLS,
        run: async (name, args) => {
          const out = await runTool(name, args, read);
          if (out.open) open = out.open;
          // One of each at most. A model that asks three times for a meal
          // card gets one card.
          if (out.card && !cards.some((c) => c.pill === out.card!.pill)) cards.push(out.card);
          return out.result;
        },
        temperature: 0.3,
        // The long answer is asked for, so it is given room; the first one
        // is a summary and 700 has always been enough for it.
        // Raised from 700 and 1,200 on 11 Oct 2026. A model that thinks
        // before it speaks spends this allowance on the thinking, and after
        // a lookup it came back with no words at all. Only what is used is
        // paid for.
        maxTokens: text === ELABORATE ? 2500 : 1500,
      });
      if (open) setSheet({ open: true, ...(open as OpenReport) });

      // R2 on the way out. The domain layer cannot produce a dose; this covers
      // the model, which can say anything.
      const filtered = filterDoses(loop.text.trim());
      if (filtered.blocked) {
        console.warn('[R2] stripped dosing sentences:', filtered.removed);
      }
      // Then the numbers: every figure in the answer must be one the model
      // was handed, in the slice, the history, a tool result or the question.
      const n7 = freshFacts.nutrition7d;
      const t0 = freshFacts.todayTotals;
      const versus: [number | null, number | null][] = [
        [n7.avgEnergy, targets.energy_kcal], [n7.avgProtein, targets.protein_g], [n7.avgFat, targets.fat_g],
        [n7.avgCarbs, targets.carbs_g], [n7.avgFibre, targets.fibre_g],
        [t0.energy, targets.energy_kcal], [t0.protein, targets.protein_g], [t0.fat, targets.fat_g],
        [t0.carbs, targets.carbs_g], [t0.fibre, targets.fibre_g],
      ];
      const checked = checkNumbers(filtered.text, {
        numbers: [
          ...messages.flatMap((m) => numbersIn(m.content)),
          ...numbersOf(targets),
          ...loop.runs.flatMap((r) => [...numbersOf(r.result), ...numbersOf(r.args)]),
        ],
        pairs: [
          ...versus.filter((v): v is [number, number] => v[0] != null && v[1] != null),
          ...loop.runs.flatMap((r) => pairsOf(r.result)),
        ],
      });
      // And the claims: a model here cannot save, so it may not say it did,
      // and a "Meals logged" line stays only if the record holds that meal.
      const eatenNames = freshFacts.mealsToday.flatMap((m) => m.items.map((i) => i.replace(/^[\d.]+ \S+ /, '').replace(/ \(\d+g\)$/, '')));
      const claims = checkClaims(checked.text, [...eatenNames, ...loop.runs.flatMap((r) => dishesIn(r.result))]);
      const reply =
        claims.text ||
        (claims.removed.length
          ? 'Nothing was saved. Use Log a meal below, or add the dish in Track meals first.'
          : checked.removed.length
            ? 'The app removed this answer: the figures in it were not in your records. Please ask again.'
            : 'The model returned no words. Please ask again.');
      // What the app did on the way, said plainly above the answer: which
      // records it read for the model, and anything it took out.
      // Reading the record and putting a card on screen are different things
      // to have done, and "looked up a meal card" said neither.
      const shows = (name: string) => name.startsWith('propose_') || name === 'prepare_report';
      const labels = (runs: typeof loop.runs) => [...new Set(runs.map((r) => toolLabel(r.name, r.args)))].join(' \u00b7 ');
      const lookedUp = loop.runs.filter((r) => !shows(r.name));
      const putUp = loop.runs.filter((r) => shows(r.name));
      const notes = [
        lookedUp.length > 0 && `Looked up by the app \u00b7 ${labels(lookedUp)}`,
        putUp.length > 0 && `Put on screen by the app \u00b7 ${labels(putUp)}`,
        checked.removed.length > 0 && removedNote(checked.removed.length),
        claims.removed.length > 0 && NOT_SAVED,
      ].filter((x): x is string => typeof x === 'string');
      if (notes.length) setThread((t) => [...t, ...notes.map((note) => ({ kind: 'note' as const, id: nextId.current++, text: note }))]);
      await appendMessage('doctor', 'assistant', reply, profileId);
      const worked = buildWorking(loop, { figures: checked.removed, doses: filtered.removed.length, claims: claims.removed });
      setThread((t) => [...t, { kind: 'answer', text: reply, at: Date.now(), working: worked }]);
      // The same cards the pills open, already holding the person's words.
      // Nothing is written by putting one on screen; see AskPills.tsx.
      if (cards.length) {
        setThread((t) => [
          ...t,
          ...cards.map((c) =>
            c.pill === 'plan'
              ? // The figures come from the person's words, read by the app;
                // the model supplied only which day, and not even that when
                // the words count it ("tomorrow"), since after midnight that
                // count is the person's to settle (PlanFlow).
                { kind: 'plan' as const, id: nextId.current++, at: Date.now(), said: c.said, ask: { ...(planRequest(c.said) ?? { protein: null, kcal: null }), ahead: countFromToday(c.said) ?? c.ahead, counted: countFromToday(c.said) !== null } }
              : { kind: 'flow' as const, pill: c.pill, id: nextId.current++, at: Date.now(), said: c.said, savedId: null },
          ),
        ]);
      }
      void maybeSummarise('doctor', settings, profileId).catch(() => {});
    } catch (e) {
      if (e instanceof LlmError) setError({ title: e.message, detail: e.body });
      else setError({ title: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };

  const empty = loaded && thread.length === 0;
  const waiting = thread.find((x): x is FlowItem => x.kind === 'flow' && x.id === awaiting);
  const ask = waiting ? PILLS[waiting.pill] : null;

  return (
    <div className="am">
      <div className="top">
        <button className="back" onClick={() => go('home')}>
          <Chevron />
          Home
        </button>
        <div className="grow" />
        {/* The first page carries the name in its own body; once there is a
            thread the header takes it over. */}
        {!empty && <span className="am-ttl">Ask Mealo</span>}
        <div className="grow" />
        {/* In words on the first page, where nobody yet knows what an eye
            would mean here; the icon once there is a title to make room for. */}
        {empty ? (
          <button className="am-see-link" onClick={() => setShowSlice((v) => !v)}>
            What it can see
          </button>
        ) : (
          <button
            className="icon-btn am-eye"
            aria-label="What it can see"
            aria-pressed={showSlice}
            onClick={() => setShowSlice((v) => !v)}
          >
            <Eye />
          </button>
        )}
      </div>

      {showSlice && (
        <div className="am-see">
          <div className="am-eyeb">Exactly what leaves this device</div>
          <pre>{slice || '(nothing yet)'}</pre>
          <p>
            No name and no identifiers. A symptom you logged appears as its
            label and your own words, up to the end of a sentence, with phone
            numbers and email addresses taken out. Assembled fresh each time
            you ask, from your records.
          </p>
          {symptoms.length > 0 && (
            <>
              <div className="am-eyeb">Open symptoms</div>
              {symptoms.map((s) => (
                <div key={s.id} className="am-sym">
                  <span>
                    {s.label ?? 'No label'}
                    <small>{s.raw_text}</small>
                  </span>
                  <button
                    className="link"
                    onClick={async () => {
                      await resolveSymptom(s.id);
                      await refresh();
                    }}
                  >
                    Resolved
                  </button>
                </div>
              ))}
            </>
          )}
          {thread.length > 0 && (
            <button
              className="link link--muted am-clear"
              onClick={async () => {
                await clearThread('doctor', profileId);
                setThread([]);
                setShowSlice(false);
              }}
            >
              Clear this conversation
            </button>
          )}
        </div>
      )}

      <div ref={threadRef} className={`am-thread${empty ? ' am-thread--first' : ''}`}>
        {/* Until the first message, and then gone. It has to be read before
            someone starts talking; in every conversation after that it would
            be a notice nobody sees any more. Waits for the stored thread, so
            it does not flash up over a conversation that is about to load. */}
        {empty && (
          <>
            <div className="am-hello">
              <div className="am-orb">
                <Bubble />
              </div>
              <h1>Ask Mealo</h1>
              <p>
                Ask about what you have tracked: your meals, medicines, weight
                and symptoms.
              </p>
              <div className="am-not">
                <strong>What this is not</strong>
                <p>
                  <b>Not a doctor.</b> It does not diagnose, and it never gives a
                  dose.
                </p>
                <p>
                  <b>Not for emergencies.</b> If something feels serious, see a
                  doctor or call your local emergency number.
                </p>
                <p>
                  <b>Not always right.</b> It is an AI. Check anything that
                  matters with a professional.
                </p>
              </div>
            </div>
            <div>
              <div className="am-eyeb am-try-h">Try asking</div>
              {TRY_ASKING.map((q) => (
                <button key={q} className="am-try" onClick={() => void send(q)}>
                  {q}
                  <Chevron dir="right" />
                </button>
              ))}
            </div>
          </>
        )}

        {thread.map((e, i) =>
          e.kind === 'week' ? (
            <WeekEntry
              key={`w${e.id}`}
              at={e.at}
              start={e.start}
              weeks={e.weeks}
              settings={settings && ready ? settings : null}
              onEarlier={() => setWeekSheet({ open: true, back: 1 })}
              onAsk={askAboutWeek}
            />
          ) : e.kind === 'report' ? (
            <ReportCard key={`r${e.id}`} at={e.at} report={e.report} />
          ) : e.kind === 'plan' ? (
            <PlanFlow
              key={`p${e.id}`}
              at={e.at}
              said={e.said}
              ask={e.ask}
              onCancel={() => setThread((t) => t.filter((x) => x !== e))}
              onWrote={() => void refresh()}
              onView={(day) => {
                setDayStart(day);
                go('day');
              }}
            />
          ) : e.kind === 'flow' ? (
            (() => {
              const Flow = e.pill === 'meal' ? MealFlow : e.pill === 'doses' ? DosesFlow : SymptomFlow;
              return (
                <Flow
                  key={`f${e.id}`}
                  at={e.at}
                  said={e.said}
                  savedId={e.savedId}
                  onRetype={() => {
                    setInput(e.said ?? '');
                    patchFlow(e.id, { said: null });
                    setAwaiting(e.id);
                    inputRef.current?.focus();
                  }}
                  onCancel={() => {
                    setThread((t) => t.filter((x) => x !== e));
                    if (awaiting === e.id) setAwaiting(null);
                  }}
                  onWrote={() => void refresh()}
                  onAddDish={() => go('log')}
                  onView={() => go('day')}
                />
              );
            })()
          ) : e.kind === 'note' ? (
            <div key={`n${e.id}`} className="am-eyeb am-eyeb--app am-note">
              <i />
              <span>{e.text}</span>
            </div>
          ) : e.kind === 'figures' ? (
            <div key={`g${e.id}`} className="am-entry">
              <div className="am-eyeb am-eyeb--app">
                <i />
                Worked out by the app · {e.figures.title.toLowerCase()}
              </div>
              <div className="am-figs">
                {e.figures.cells.map((c) => (
                  <div key={c.label}>
                    <div className="am-fig-v">
                      {c.value} {c.of && <small>{c.of}</small>}
                    </div>
                    <div className="am-fig-l">{c.label}</div>
                  </div>
                ))}
              </div>
            </div>
          ) : e.kind === 'asked' ? (
            <div key={i} className="am-q">
              <div className="am-q-t">{entryTime(e.at)}</div>
              <div className="am-q-x">{e.text}</div>
            </div>
          ) : e.kind === 'stop' ? (
            <div key={i} className="am-entry">
              <div className={`am-eyeb ${e.title ? 'am-eyeb--warn' : 'am-eyeb--bad'}`}>
                <i />
                Stopped by the app · not sent to any AI
              </div>
              {/* Red is for an emergency. A gate's stop is amber: it is a
                  "not here", and must not be read as "go to hospital". */}
              <div className="am-stop" data-gate={e.title ? '1' : undefined}>
                <div className="am-stop-t">{e.title ?? 'Seek care now'}</div>
                <p>{e.text}</p>
              </div>
            </div>
          ) : (
            <div key={i} className="am-entry">
              <div className="am-src">
                <span className="am-ai">AI</span>
                <span className="am-eyeb">Ask Mealo</span>
              </div>
              <Answer text={e.text} />
              {working && e.kind === 'answer' && e.working && <WorkingCard w={e.working} />}
            </div>
          ),
        )}
        {!busy && ready && canElaborate(thread) && (
          <button className="am-more" onClick={() => void send(ELABORATE)}>
            Elaborate
            <Chevron dir="down" size={13} />
          </button>
        )}
        {busy && <p className="am-wait">Reading your records…</p>}

        {error && (
          <div className="result result--fail">
            <strong>{error.title}</strong>
            {error.detail && <pre>{error.detail}</pre>}
          </div>
        )}
        <div ref={endRef} />
      </div>

      <div className="am-dock">
        {settings && !ready && (
          <p className="am-nokey">
            Ask Mealo needs a model provider.{' '}
            <button className="link" onClick={() => go('dev')}>
              Set one up in Dev
            </button>
          </p>
        )}
        <div className="am-pills">
          <button className="am-pill-go" onClick={() => setSheet((s) => ({ ...s, open: true }))}>
            <FileIcon size={15} />
            Generate a report
          </button>
          <button onClick={() => setWeekSheet({ open: true, back: 0 })}>Your week</button>
          <button onClick={() => startPill('meal')}>{PILLS.meal.label}</button>
          {/* Only while a dose is waiting. A pill that opens onto "nothing is
              due" most of the day teaches people not to press it. */}
          {dueNow && <button onClick={() => startPill('doses')}>{PILLS.doses.label}</button>}
          <button onClick={() => startPill('symptom')}>{PILLS.symptom.label}</button>
          <button onClick={() => setHistory(true)}>Symptom history</button>
        </div>
        <div className="am-bar">
          <textarea
            id="doctor-input"
            ref={inputRef}
            rows={1}
            value={input}
            placeholder={ask?.asks ?? 'Ask about your records'}
            aria-label={ask?.asks ?? 'Ask about your records'}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void send();
              }
            }}
          />
          <button
            className="am-send"
            aria-label="Send"
            onClick={() => void send()}
            disabled={busy || !input.trim()}
          >
            <ArrowUp />
          </button>
        </div>
      </div>

      <WeekSheet
        open={weekSheet.open}
        back={weekSheet.back}
        onBack={(back) => setWeekSheet((w) => ({ ...w, back }))}
        settings={settings && ready ? settings : null}
        onClose={() => setWeekSheet((w) => ({ ...w, open: false }))}
        onAsk={askAboutWeek}
      />
      <SymptomHistory open={history} onClose={() => setHistory(false)} onLog={() => startPill('symptom')} onChanged={() => void refresh()} />
      <ReportSheet
        open={sheet.open}
        scope={sheet.scope}
        days={sheet.days}
        aud={sheet.aud}
        settings={settings && ready ? settings : null}
        onAud={(aud) => setSheet((s) => ({ ...s, aud }))}
        onScope={(scope) => setSheet((s) => ({ ...s, scope }))}
        onDays={(days) => setSheet((s) => ({ ...s, days }))}
        onClose={() => setSheet((s) => ({ ...s, open: false }))}
        onMade={(report) => {
          setSheet((s) => ({ ...s, open: false }));
          setThread((t) => [...t, { kind: 'report', id: nextId.current++, at: Date.now(), report }]);
        }}
      />
    </div>
  );
}
