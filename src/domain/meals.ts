/**
 * Thali's domain operations.
 *
 * Two ways to record a meal, both first-class:
 *
 *   text    "2 roti, dal tadka, dahi" — parsed locally, matched against the
 *           bundled tables, and only sent to the model when matching fails.
 *
 *   direct  protein / fat / carbs / fibre typed straight off a label. No
 *           matching, no model, no argument. For packaged food and whey this
 *           is faster and more accurate than any lookup.
 *
 * `source` on every item records which path produced the numbers. A 'direct'
 * row is something the user read off a packet, and must never be overwritten
 * by a later table match.
 */

import { scopedDb, type Writer } from '../db/scope';
import { activeProfile } from '../lib/active-profile';
import {
  customFoodRow,
  dishNamed,
  isListFood,
  matchFood,
  parseMealText,
  withParts,
  type ParsedItem,
  rememberAlias,
  scaleMacros,
  type Food,
} from './foods';
import { toMeasure } from './measures';
import { isServing, servingMacros, servingWord } from './samplelist';
import { canTick, nextPlanState, tickStamp, type PlanState } from './plan';
import { guessSlot, normaliseSlot, type SlotId } from './slots';
import {
  resolveFor,
  upsertPortion,
  type Basis,
  type Resolution,
} from './portions';

const db = scopedDb('nutritionist');

/** The day has six slots now; see domain/slots.ts. */
export type MealType = SlotId;
export type ItemSource = 'direct' | 'matched' | 'model';

export type Meal = {
  id: string;
  eaten_at: number;
  raw_text: string | null;
  meal_type: string | null;
  updated_at: number;
  deleted_at: number | null;
};

export type MealItem = {
  id: string;
  meal_id: string;
  label: string;
  food_id: string | null;
  quantity: number | null;
  unit: string | null;
  net_weight_g: number | null;
  energy_kcal: number | null;
  protein_g: number | null;
  fat_g: number | null;
  carbs_g: number | null;
  fibre_g: number | null;
  source: ItemSource;
  /** NULL when logged as eaten; see domain/plan.ts. */
  plan_state: PlanState | null;
  updated_at: number;
  deleted_at: number | null;
};

export type Macros = {
  energy_kcal: number;
  protein_g: number;
  fat_g: number;
  carbs_g: number;
  fibre_g: number;
};

export const ZERO: Macros = {
  energy_kcal: 0,
  protein_g: 0,
  fat_g: 0,
  carbs_g: 0,
  fibre_g: 0,
};

/** A parsed item plus whatever the matcher found for it, pre-confirmation. */
export type DraftItem = {
  /** Existing log snapshot: keep its figures and missing weight until explicitly repriced. */
  logged?: MealItem;
  label: string;
  quantity: number | null;
  /** Canonical measure id — see domain/measures.ts. */
  unit: string | null;
  food: Food | null;
  /** Net weight this portion works out to. */
  grams: number;
  /** How that weight was arrived at, so the UI can be honest about it. */
  basis: Basis;
  portionNote: string;
  /** False when the grams came from a generic table rather than this dish. */
  portionMeasured: boolean;
  matchScore: number;
  source: ItemSource;
  energy_kcal: number | null;
  protein_g: number | null;
  fat_g: number | null;
  carbs_g: number | null;
  fibre_g: number | null;
};

export function startOfToday(d = new Date()): number {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x.getTime();
}

export const guessMealType = guessSlot;

// ------------------------------------------------------------- drafting

function withPortion(
  base: Omit<
    DraftItem,
    'grams' | 'basis' | 'portionNote' | 'portionMeasured' | 'unit'
  >,
  res: Resolution,
): DraftItem {
  return {
    ...base,
    unit: res.measure,
    grams: res.grams,
    basis: res.basis,
    portionNote: res.note,
    portionMeasured: res.measured,
  };
}

/**
 * "2 egg omelette with d'lecta cheddar cheese" is two things eaten, and was
 * drafted as one: the whole phrase went to the matcher, the nearest dish was
 * Omelette, and the cheese and its calories vanished without a word. The
 * card showed "Omelette, 2 egg" and nothing to say anything was left out.
 *
 * So what follows "with" becomes its own item, looked up on its own, and
 * shown as not in the food table when it is not. The exception is a phrase
 * that is itself a dish, by its exact name or by a match the person
 * confirmed before: "curd with rice" stays whole when that is in the table.
 * A fuzzy match does not count, since a fuzzy match is how the cheese got
 * lost.
 *
 * The first piece keeps the amount typed ("2 egg"). The rest are read as
 * typed, so "with 2 slice cheese" keeps its own.
 */
async function apart(items: ParsedItem[]): Promise<ParsedItem[]> {
  const out: ParsedItem[] = [];
  for (const p of items) {
    const parts = withParts(p.label);
    if (parts.length < 2) {
      out.push(p);
      continue;
    }
    const whole = await matchFood(p.label);
    if (whole && whole.via !== 'fuzzy') {
      out.push(p);
      continue;
    }
    out.push({ ...p, label: parts[0] });
    for (const rest of parts.slice(1)) out.push(...parseMealText(rest));
  }
  return out;
}

/**
 * A dish's weight and figures for an amount: the one place a draft is priced.
 *
 * Most dishes are per 100 g and go through the portion resolver. A sample
 * dish given per dosa or per bowl (samplelist.ts) is counted instead: the
 * quantity times the published figure for one, whatever measure was asked
 * for, with no weight, because the source has no weight that is true of the
 * dish as eaten.
 */
async function priced(
  food: Food | null,
  quantity: number | null,
  unit: string | null,
): Promise<{ res: Resolution; macros: ReturnType<typeof scaleMacros> | null }> {
  if (food && isServing(food)) {
    const q = quantity == null || quantity <= 0 ? 1 : quantity;
    const word = servingWord(food);
    const who = food.source_db.replace(/\s*\d{4}$/, '');
    return {
      res: {
        grams: 0,
        basis: 'serving',
        measure: word,
        quantity: q,
        measured: false,
        note: `${q} × ${word}, as ${who}’s recipe makes it`,
      },
      macros: servingMacros(food, q),
    };
  }
  const res = await resolveFor(food?.id ?? null, quantity, unit);
  return { res, macros: food ? scaleMacros(food, res.grams) : null };
}

/** A draft for a dish picked on screen, at an amount. */
export async function draftFor(food: Food, quantity: number, unit: string | null): Promise<DraftItem> {
  const { res, macros } = await priced(food, quantity, unit);
  return withPortion(
    { label: food.name, quantity, food, matchScore: 1, source: 'matched', ...macros! },
    res,
  );
}

/** What a saved item records as its weight: none for a dish never weighed. */
const weightOf = (it: DraftItem): number | null => it.logged ? it.logged.net_weight_g : (it.food && isServing(it.food) ? null : it.grams);

/** Editing a saved meal must not silently apply today's library nutrition. */
export function draftFromLogged(row: MealItem, food: Food | null): DraftItem {
  return {
    logged: row, label: row.label, quantity: row.quantity, unit: row.unit, food,
    grams: row.net_weight_g ?? 0, basis: 'weight',
    portionNote: 'Amounts and figures saved with this meal', portionMeasured: false,
    matchScore: food ? 1 : 0, source: row.source,
    energy_kcal: row.energy_kcal, protein_g: row.protein_g, fat_g: row.fat_g,
    carbs_g: row.carbs_g, fibre_g: row.fibre_g,
  };
}

function scaleLogged(item: DraftItem, ratio: number, quantity: number | null, grams: number | null): DraftItem {
  const scaled = { ...item.logged!, quantity, net_weight_g: grams };
  for (const key of ['energy_kcal', 'protein_g', 'fat_g', 'carbs_g', 'fibre_g'] as const) {
    scaled[key] = item[key] === null ? null : item[key] * ratio;
  }
  return draftFromLogged(scaled, item.food);
}

/** Turn typed text into draft items, using local matching only. */
export async function draftFromText(text: string): Promise<DraftItem[]> {
  const parsed = await apart(parseMealText(text));
  const out: DraftItem[] = [];

  for (const p of parsed) {
    const match = await matchFood(p.label);
    // The weight comes from the dish's own recorded portions when it has any,
    // and only falls back to a household size when it has none. This is the
    // difference between "2 roti" meaning 80g and meaning 200g.
    const { res, macros } = await priced(match?.food ?? null, p.quantity, p.unit);

    if (match) {
      out.push(
        withPortion(
          {
            label: p.label,
            quantity: p.quantity,
            food: match.food,
            matchScore: match.score,
            source: 'matched',
            ...macros!,
          },
          res,
        ),
      );
    } else {
      out.push(
        withPortion(
          {
            label: p.label,
            quantity: p.quantity,
            food: null,
            matchScore: 0,
            source: 'direct',
            energy_kcal: null,
            protein_g: null,
            fat_g: null,
            carbs_g: null,
            fibre_g: null,
          },
          res,
        ),
      );
    }
  }
  return out;
}

/**
 * Recompute one draft row after the user changed its quantity, measure or
 * matched dish. The single place that keeps grams and macros consistent.
 */
export async function repriceItem(
  item: DraftItem,
  change: { quantity?: number | null; unit?: string | null; food?: Food | null },
): Promise<DraftItem> {
  const food = change.food !== undefined ? change.food : item.food;
  const quantity = change.quantity !== undefined ? change.quantity : item.quantity;
  const unit = change.unit !== undefined ? change.unit : item.unit;

  if (item.logged && change.food === undefined) {
    if (unit === item.unit) {
      if (quantity === item.quantity) return item;
      const ratio = (quantity ?? 1) / (item.quantity || 1);
      return scaleLogged(item, ratio, quantity, item.logged.net_weight_g === null ? null : item.grams * ratio);
    }
    if (!food) throw new Error('This dish is no longer in the food table. Keep its saved measure or select a dish before changing units.');
  }

  const { res, macros: scaled } = await priced(food, quantity, unit);
  const macros = scaled
    ? scaled
    : {
        energy_kcal: item.energy_kcal,
        protein_g: item.protein_g,
        fat_g: item.fat_g,
        carbs_g: item.carbs_g,
        fibre_g: item.fibre_g,
      };

  return withPortion(
    {
      label: item.label,
      quantity,
      food,
      matchScore: food ? (change.food !== undefined ? 1 : item.matchScore) : 0,
      source: food ? 'matched' : item.source,
      ...macros,
    },
    res,
  );
}

/** Grams edited by hand — keep the number, drop the claim about where it came from. */
export function withManualGrams(item: DraftItem, grams: number): DraftItem {
  if (item.logged) {
    if (!item.logged.net_weight_g) return item;
    return scaleLogged(item, grams / item.grams, item.quantity, grams);
  }
  // A dish counted by the dosa has no weight to set: a typed one would be
  // a number its figures do not follow.
  if (item.food && isServing(item.food)) return item;
  return {
    ...item,
    grams,
    basis: 'weight',
    portionNote: `${grams}g, set by hand`,
    portionMeasured: true,
    ...(item.food ? scaleMacros(item.food, grams) : {}),
  };
}

/** How many items in a draft resolved locally — the Phase 2 exit metric. */
export function localHitRate(items: DraftItem[]): number {
  if (items.length === 0) return 0;
  return items.filter((i) => i.food !== null).length / items.length;
}

// ------------------------------------------------------------- writes

export type MealOpts = {
  rawText?: string | null;
  mealType?: MealType;
  eatenAt?: number;
  /** Logged ahead of its time; the caller decides with plansAt. */
  planned?: boolean;
};

/**
 * Save a meal and its items as one unit: the meal and every item land, or
 * nothing does (scope.ts, `atomically`). Then the app learns from it.
 */
export async function saveMeal(items: DraftItem[], opts: MealOpts = {}): Promise<string> {
  const id = await db.atomically((tx) => writeMeal(tx, items, opts));
  await learnFrom(items);
  return id;
}

/**
 * Save a meal from a sample dish and keep the dish in My food table, as one
 * unit: the new dish and the meal pointing at it land together or not at all.
 *
 * The meal points at the kept dish rather than the sample one, so from this
 * meal on it is the person's own: it syncs within the household, a katori
 * weighed against it is remembered, and the list can be removed without it.
 * Earlier meals logged from the sample dish are left as they are.
 *
 * Refused for a dish given per piece (no per-100 g figure to keep) and for a
 * name the food table already has, which would otherwise be a second dish
 * of one name.
 */
export async function saveMealKeeping(item: DraftItem, opts: MealOpts = {}): Promise<string> {
  const sample = item.food;
  if (!sample || !isListFood(sample.id) || isServing(sample)) throw new Error('Only a sample dish given per 100 g can be kept.');
  const clash = await dishNamed(sample.name);
  if (clash) throw new Error(`My food table already has ${clash.name}.`);

  let kept: DraftItem = item;
  const id = await db.atomically(async (tx) => {
    const foodId = await tx.insert('custom_foods', customFoodRow({ ...sample, per_unit: '100g' }));
    kept = { ...item, food: { ...sample, id: foodId, source_db: 'custom', per_unit: '100g', is_custom: 1 } };
    return writeMeal(tx, [kept], opts);
  });
  await learnFrom([kept]);
  return id;
}

/** Several meals as one unit: a planned day is saved whole or not at all. */
export async function saveMeals(meals: { items: DraftItem[]; opts: MealOpts }[]): Promise<string[]> {
  const ids = await db.atomically(async (tx) => {
    const out: string[] = [];
    for (const m of meals) out.push(await writeMeal(tx, m.items, m.opts));
    return out;
  });
  for (const m of meals) await learnFrom(m.items);
  return ids;
}

async function writeMeal(w: Writer, items: DraftItem[], opts: MealOpts): Promise<string> {
  const mealId = await w.insert('meals', {
    eaten_at: opts.eatenAt ?? Date.now(),
    raw_text: opts.rawText ?? null,
    meal_type: opts.mealType ?? guessMealType(),
    deleted_at: null,
  });

  for (const it of items) {
    await w.insert('meal_items', {
      meal_id: mealId,
      // The dish's own name when one matched: the typed words are already
      // kept on the meal as raw_text, and a row reading "teacup filter
      // coffee" is the parser's working, not what you ate.
      label: it.food?.name ?? it.label,
      food_id: it.food?.id ?? null,
      quantity: it.quantity,
      unit: it.unit,
      net_weight_g: weightOf(it),
      energy_kcal: it.energy_kcal,
      protein_g: it.protein_g,
      fat_g: it.fat_g,
      carbs_g: it.carbs_g,
      fibre_g: it.fibre_g,
      source: it.source,
      plan_state: opts.planned ? 'planned' : null,
      deleted_at: null,
    });
  }
  return mealId;
}

/**
 * What a saved meal teaches: the words typed for a dish, and a portion from
 * a weight typed by hand. After the save, not inside it: learning is a
 * side effect, and a failure here must not make a saved meal look unsaved.
 */
async function learnFrom(items: DraftItem[]): Promise<void> {
  for (const it of items) {
    try {
      await learnOne(it);
    } catch (e) {
      console.warn('[meals] nothing learned from', it.label, e);
    }
  }
}

async function learnOne(it: DraftItem): Promise<void> {
  // Only learn from matches the user kept.
  if (it.food && it.source === 'matched') {
    await rememberAlias(it.label, it.food.id);
  }
  // Learn the portion, but only from a weight the user actually set. A
  // household guess the app made must never come back as "your katori" —
  // that would launder an assumption into a measurement. `basis === 'weight'`
  // means the grams were typed, not derived.
  //
  // Saved as 'derived', which upsertPortion will not let overwrite anything
  // measured, so a real figure always wins and never the other way round.
  const measure = it.unit ? toMeasure(it.unit) : null;
  if (
    it.food &&
    measure &&
    measure.kind !== 'weight' &&
    it.basis === 'weight' &&
    it.grams > 0 &&
    it.quantity &&
    it.quantity > 0
  ) {
    await upsertPortion({
      foodId: it.food.id,
      measure: measure.id,
      quantity: it.quantity,
      netWeightG: it.grams,
      source: 'derived',
    });
  }
}

/**
 * Remove one item. The meal it belonged to is removed too if that empties it,
 * so the day never shows a heading with nothing under it.
 */
export async function deleteMealItem(itemId: string): Promise<void> {
  const rows = await db.query<{ meal_id: string }>(
    `SELECT meal_id FROM meal_items
      WHERE id = ? AND profile_id = ? AND deleted_at IS NULL`,
    [itemId, activeProfile()],
  );
  await db.softDelete('meal_items', itemId);
  const mealId = rows[0]?.meal_id;
  if (!mealId) return;
  const left = await db.query<{ n: number }>(
    `SELECT COUNT(*) AS n FROM meal_items
      WHERE meal_id = ? AND profile_id = ? AND deleted_at IS NULL`,
    [mealId, activeProfile()],
  );
  if (Number(left[0]?.n ?? 0) === 0) await db.softDelete('meals', mealId);
}

/** Correct an item in place — the amount changed, not what was eaten. */
export async function updateMealItem(
  itemId: string,
  item: DraftItem,
): Promise<void> {
  await db.update('meal_items', itemId, {
    label: item.label,
    food_id: item.food?.id ?? item.logged?.food_id ?? null,
    quantity: item.quantity,
    unit: item.unit,
    net_weight_g: weightOf(item),
    energy_kcal: item.energy_kcal,
    protein_g: item.protein_g,
    fat_g: item.fat_g,
    carbs_g: item.carbs_g,
    fibre_g: item.fibre_g,
    source: item.source,
    deleted_at: null,
  });
}

/**
 * Tap a planned item's circle: planned → eaten → skipped → planned.
 *
 * Refused before the day comes, here and not only by a disabled button, so
 * nothing can mark tomorrow's lunch eaten. An item logged as eaten has no
 * circle and is left alone.
 */
export async function cyclePlan(
  item: Pick<MealItem, 'id' | 'plan_state' | 'meal_id'>,
  dayStart: number,
  now = new Date(),
): Promise<PlanState | null> {
  if (!canTick(dayStart, now)) throw new Error('A planned meal can be ticked on its day, not before');
  const next = nextPlanState(item.plan_state);
  if (next === null) return item.plan_state;
  await db.update('meal_items', item.id, { plan_state: next });
  // Eaten now carries when it was eaten (tickStamp). On the meal, which is
  // where the time lives: the last item ticked sets it. Skipped or set back
  // to a plan leaves it, since neither counts toward anything.
  if (next === 'eaten') {
    const meal = await db.query<{ meal_type: string | null }>(
      'SELECT meal_type FROM meals WHERE id = ? AND profile_id = ?',
      [item.meal_id, activeProfile()],
    );
    const at = meal[0] ? tickStamp(dayStart, normaliseSlot(meal[0].meal_type), now) : null;
    if (at !== null) await db.update('meals', item.meal_id, { eaten_at: at });
  }
  return next;
}

/** Move an item's meal into a different slot. */
/**
 * Put a meal at the time it was eaten ("Eaten at", 15 Oct 2026). The meal,
 * not the item, holds the time, so every dish in it moves together.
 */
export async function setMealTime(mealId: string, eatenAt: number): Promise<void> {
  await db.update('meals', mealId, { eaten_at: eatenAt });
}

/** When a meal was eaten, for the editor to start from. */
export async function mealTime(mealId: string): Promise<number | null> {
  const rows = await db.query<{ eaten_at: number }>(
    'SELECT eaten_at FROM meals WHERE id = ? AND profile_id = ?',
    [mealId, activeProfile()],
  );
  return rows[0]?.eaten_at ?? null;
}

export async function setMealSlot(
  mealId: string,
  mealType: MealType,
): Promise<void> {
  await db.update('meals', mealId, { meal_type: mealType });
}

export async function deleteMeal(id: string): Promise<void> {
  await db.softDelete('meals', id);
  const items = await db.query<{ id: string }>(
    `SELECT id FROM meal_items
      WHERE meal_id = ? AND profile_id = ? AND deleted_at IS NULL`,
    [id, activeProfile()],
  );
  for (const i of items) await db.softDelete('meal_items', i.id);
}

// ------------------------------------------------------------- reads

export async function mealsOn(dayStart = startOfToday()): Promise<Meal[]> {
  return db.query<Meal>(
    `SELECT * FROM meals
      WHERE profile_id = ? AND deleted_at IS NULL
        AND eaten_at >= ? AND eaten_at < ?
      ORDER BY eaten_at DESC`,
    [activeProfile(), dayStart, dayStart + 86_400_000],
  );
}

/**
 * Every meal in a window with its items, oldest first, for the report. Two
 * queries whatever the span: ninety days read a day at a time would be
 * ninety round trips to the worker for one file.
 */
export async function mealsBetween(
  fromMs: number,
  toMs: number,
  profileId = activeProfile(),
): Promise<{ meal: Meal; items: MealItem[] }[]> {
  const meals = await db.query<Meal>(
    `SELECT * FROM meals
      WHERE profile_id = ? AND deleted_at IS NULL
        AND eaten_at >= ? AND eaten_at < ?
      ORDER BY eaten_at ASC`,
    [profileId, fromMs, toMs],
  );
  const items = await itemsFor(meals.map((m) => m.id), profileId);
  return meals
    .map((meal) => ({ meal, items: items.filter((i) => i.meal_id === meal.id) }))
    .filter((m) => m.items.length > 0);
}

/**
 * When each item in a window was eaten and whether it was a plan — for the
 * calendar's dots, which tell an eaten day from a day with only plans.
 */
export async function mealRange(
  fromMs: number,
  toMs: number,
): Promise<{ eaten_at: number; plan_state: PlanState | null }[]> {
  const me = activeProfile();
  return db.query<{ eaten_at: number; plan_state: PlanState | null }>(
    `SELECT m.eaten_at, i.plan_state
       FROM meals m
       JOIN meal_items i ON i.meal_id = m.id
      WHERE m.profile_id = ? AND i.profile_id = ?
        AND m.deleted_at IS NULL AND i.deleted_at IS NULL
        AND m.eaten_at >= ? AND m.eaten_at < ?`,
    [me, me, fromMs, toMs],
  );
}

export async function itemsFor(mealIds: string[], profileId = activeProfile()): Promise<MealItem[]> {
  if (mealIds.length === 0) return [];
  const holes = mealIds.map(() => '?').join(',');
  return db.query<MealItem>(
    `SELECT * FROM meal_items
      WHERE profile_id = ? AND deleted_at IS NULL AND meal_id IN (${holes})`,
    [profileId, ...mealIds],
  );
}

export function totalMacros(items: MealItem[]): Macros {
  return items.reduce<Macros>(
    (acc, i) => ({
      energy_kcal: acc.energy_kcal + (i.energy_kcal ?? 0),
      protein_g: acc.protein_g + (i.protein_g ?? 0),
      fat_g: acc.fat_g + (i.fat_g ?? 0),
      carbs_g: acc.carbs_g + (i.carbs_g ?? 0),
      fibre_g: acc.fibre_g + (i.fibre_g ?? 0),
    }),
    { ...ZERO },
  );
}

/** True when any item is missing numbers — the totals are then a floor. */
export function hasGaps(items: MealItem[]): boolean {
  return items.some((i) => i.energy_kcal === null);
}

export function round(n: number): number {
  return Math.round(n * 10) / 10;
}
