import { scopedDb } from '../../src/db/scope';
import { draftFromLogged, itemsFor, repriceItem, updateMealItem, withManualGrams } from '../../src/domain/meals';
import type { Food } from '../../src/domain/foods';

export async function mealHistory(check: (name: string, ok: boolean) => void) {
  const db = scopedDb('nutritionist');
  const meal = await db.insert('meals', { eaten_at: Date.now(), meal_type: 'lunch', deleted_at: null });
  const id = await db.insert('meal_items', { meal_id: meal, food_id: 'list:removed-fixture', label: 'Historical fixture', quantity: 2, unit: 'dosa', net_weight_g: null, energy_kcal: 123, protein_g: 7, fat_g: 3, carbs_g: 14, fibre_g: null, source: 'matched', deleted_at: null });
  const original = (await itemsFor([meal]))[0];
  const changedFood = { id: original.food_id!, name: original.label, source_db: 'fixture', per_unit: '1 dosa', energy_kcal: 999, protein_g: 99, fat_g: 99, carbs_g: 99, fibre_g: 99, is_custom: 0 } as Food;
  const unchanged = draftFromLogged(original, changedFood);
  await updateMealItem(id, unchanged);
  let saved = (await itemsFor([meal]))[0];
  check('saving unchanged historical meal ignores changed library nutrition', saved.energy_kcal === 123 && saved.protein_g === 7 && saved.fibre_g === null);
  check('counted historical meal keeps unknown weight', saved.net_weight_g === null);
  const removed = draftFromLogged(saved, null);
  await updateMealItem(id, removed);
  saved = (await itemsFor([meal]))[0];
  check('removed source dish keeps saved nutrition and source id', saved.energy_kcal === 123 && saved.food_id === original.food_id && saved.net_weight_g === null);
  const doubled = await repriceItem(removed, { quantity: 4 });
  await updateMealItem(id, doubled);
  saved = (await itemsFor([meal]))[0];
  check('quantity edit scales saved nutrition even without the source dish', saved.energy_kcal === 246 && saved.protein_g === 14 && saved.quantity === 4);
  check('quantity edit preserves unknown fibre and counted weight', saved.fibre_g === null && saved.net_weight_g === null);
  check('returning to original quantity restores original saved figures', (await repriceItem(doubled, { quantity: 2 })).energy_kcal === 123);
  let refused = false;
  try { await repriceItem(removed, { unit: 'bowl' }); } catch { refused = true; }
  check('missing dish cannot silently invent nutrition for another unit', refused);
  check('counted historical item cannot acquire an invented manual weight', withManualGrams(removed, 200).logged?.net_weight_g === null);
}
